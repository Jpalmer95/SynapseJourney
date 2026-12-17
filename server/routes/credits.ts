import type { Express, Request, Response } from "express";
import { z } from "zod";
import { isAuthenticated, optionalAuth } from "../replit_integrations/auth";
import { isAdminEmail } from "../auth/localAuth";
import {
  CREDIT_PACKS,
  MICROS_PER_USD,
  getCreditPackById,
  getPublicModeRoutingTable,
  getPublicMultimodalRoutingTable,
  getUserCreditSummary,
  getUserCreditTransactions,
  setUserCreditTierPreference,
  grantUserCredits,
  createStripeCreditCheckoutSession,
  verifyStripeWebhookSignature,
  isCreditsInferenceConfigured,
  isCreditsTtsEconomyConfigured,
  isCreditsTtsExpressiveConfigured,
  isCreditsRealtimeVoiceConfigured,
  isStripeCheckoutConfigured,
  getCreditsMarkupMultiplier,
  getMaxSingleCallRawUsd,
  ensurePlatformCreditConfigLoaded,
  savePlatformCreditConfig,
  getEnvDefaultCreditModels,
  getOpenRouterModelCatalog,
  getCachedOpenRouterPricing,
  type PlatformCreditModelOverrides,
} from "../credits-router";

function resolveSafeOrigin(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0]?.trim() || req.protocol || "https";
  const host = (req.headers["x-forwarded-host"] as string)?.split(",")[0]?.trim() || req.get("host") || "synapsejourney.org";
  return `${proto}://${host}`;
}

export function registerCreditsRoutes(app: Express) {
  // Wallet status, transparent routing table, and credit packs
  app.get("/api/credits/status", optionalAuth, async (req: any, res: Response) => {
    try {
      await ensurePlatformCreditConfigLoaded();
      // Warm OpenRouter pricing cache in background if cold so estimates stay real-time without slowing response
      void getOpenRouterModelCatalog();
      const userId: string | undefined = req.user?.claims?.sub;
      const balance = userId ? await getUserCreditSummary(userId) : null;
      const transactions = userId ? await getUserCreditTransactions(userId, 25) : [];
      const tier = balance?.creditTierPreference || "balanced";

      res.json({
        creditsInferenceConfigured: isCreditsInferenceConfigured(),
        ttsEconomyConfigured: isCreditsTtsEconomyConfigured(),
        ttsExpressiveConfigured: isCreditsTtsExpressiveConfigured(),
        realtimeVoiceConfigured: isCreditsRealtimeVoiceConfigured(),
        stripeConfigured: isStripeCheckoutConfigured(),
        markupMultiplier: getCreditsMarkupMultiplier(),
        packs: CREDIT_PACKS.map((p) => ({
          ...p,
          priceUsd: p.priceCents / 100,
        })),
        modeRouting: getPublicModeRoutingTable(tier),
        multimodalRouting: getPublicMultimodalRoutingTable(),
        balance,
        transactions,
      });
    } catch (err) {
      console.error("[Credits] Error loading status:", err);
      res.status(500).json({ error: "Failed to load credit wallet status" });
    }
  });

  // Update learner's credit routing tier preference (economy | balanced | frontier)
  app.put("/api/credits/tier", isAuthenticated, async (req: any, res: Response) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = z
        .object({ tier: z.enum(["economy", "balanced", "frontier"]) })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid tier preference" });
      }
      const updated = await setUserCreditTierPreference(userId, parsed.data.tier);
      res.json({
        balance: updated,
        modeRouting: getPublicModeRoutingTable(updated.creditTierPreference),
      });
    } catch (err) {
      console.error("[Credits] Error updating tier preference:", err);
      res.status(500).json({ error: "Failed to update tier preference" });
    }
  });

  // Create a Stripe Checkout session for a server-allowlisted prepaid pack
  app.post("/api/credits/checkout", isAuthenticated, async (req: any, res: Response) => {
    try {
      if (!isStripeCheckoutConfigured()) {
        return res.status(503).json({
          error: "STRIPE_NOT_CONFIGURED",
          message:
            "Prepaid credit checkout is not activated on this server yet. You can still use all courses for free or connect your own AI key / subscription in Settings.",
        });
      }

      const parsed = z.object({ packId: z.string().min(1).max(64) }).safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid packId" });
      }
      const pack = getCreditPackById(parsed.data.packId);
      if (!pack) {
        return res.status(400).json({ error: "Unknown credit pack" });
      }

      const userId = req.user.claims.sub;
      const userEmail = req.user.claims.email || null;
      const origin = resolveSafeOrigin(req);

      const session = await createStripeCreditCheckoutSession({
        userId,
        userEmail,
        pack,
        successUrl: `${origin}/settings?credits_purchase=success&pack=${encodeURIComponent(pack.id)}`,
        cancelUrl: `${origin}/settings?credits_purchase=cancelled`,
      });

      res.json({
        sessionId: session.sessionId,
        checkoutUrl: session.checkoutUrl,
      });
    } catch (err: any) {
      console.error("[Credits] Checkout creation error:", err);
      res.status(500).json({ error: err?.message || "Failed to start checkout" });
    }
  });

  // Stripe Webhook — strictly verifies HMAC-SHA256 against req.rawBody & grants credits idempotently
  app.post("/api/credits/webhook", async (req: Request, res: Response) => {
    try {
      const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
      if (!webhookSecret) {
        return res.status(503).json({ error: "Webhook secret not configured" });
      }

      const rawBody = req.rawBody as Buffer | string | undefined;
      if (!rawBody) {
        return res.status(400).json({ error: "Missing raw request body" });
      }

      const sigHeader = req.headers["stripe-signature"] as string | undefined;
      const verification = verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret);
      if (!verification.valid) {
        console.warn("[Credits Webhook] Rejected invalid signature:", verification.reason);
        return res.status(400).json({ error: "Invalid signature" });
      }

      const event = typeof req.body === "object" && req.body ? (req.body as any) : JSON.parse(rawBody.toString());
      if (event?.type === "checkout.session.completed") {
        const session = event.data?.object;
        if (session?.payment_status !== "paid") {
          return res.json({ received: true, skipped: "unpaid" });
        }

        const userId = String(session.metadata?.userId || session.client_reference_id || "").trim();
        const packId = String(session.metadata?.packId || "").trim();
        const pack = getCreditPackById(packId);
        // Never trust arbitrary client amounts — verify against allowlisted pack & amount_total
        const creditMicros = pack
          ? pack.creditMicros
          : Number(session.amount_total || 0) * 10_000; // cents * 10,000 = micros

        if (!userId || !Number.isInteger(creditMicros) || creditMicros <= 0) {
          console.error("[Credits Webhook] Missing userId or invalid creditMicros:", { userId, packId, creditMicros });
          return res.status(400).json({ error: "Invalid session metadata" });
        }

        const result = await grantUserCredits({
          userId,
          amountMicros: creditMicros,
          kind: "purchase",
          stripeEventId: String(event.id),
          stripeSessionId: String(session.id),
          description: pack
            ? `Purchased ${pack.name} ($${(pack.priceCents / 100).toFixed(2)})`
            : `Purchased $${(creditMicros / MICROS_PER_USD).toFixed(2)} prepaid credits`,
          metadata: {
            packId: pack?.id || "custom",
            amountTotalCents: session.amount_total,
            currency: session.currency,
          },
        });

        console.log(
          `[Credits Webhook] Event ${event.id} for user=${userId}: applied=${result.applied}, balance=$${(result.balanceMicros / MICROS_PER_USD).toFixed(4)}`,
        );
      }

      res.json({ received: true });
    } catch (err: any) {
      console.error("[Credits Webhook] Processing error:", err);
      res.status(500).json({ error: "Webhook processing failed" });
    }
  });

  // Admin-only credit grant (useful for professor/faculty demo grants or manual refunds)
  app.post("/api/credits/admin/grant", isAuthenticated, async (req: any, res: Response) => {
    try {
      if (!isAdminEmail(req.user?.claims?.email)) {
        return res.status(403).json({ error: "Admin access required" });
      }
      const parsed = z
        .object({
          targetUserId: z.string().min(1),
          amountUsd: z.number().positive().max(250),
          note: z.string().min(2).max(200).default("Admin demo/scholarship credit grant"),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid grant payload", details: parsed.error.flatten() });
      }

      const amountMicros = Math.round(parsed.data.amountUsd * MICROS_PER_USD);
      const granted = await grantUserCredits({
        userId: parsed.data.targetUserId,
        amountMicros,
        kind: "admin_grant",
        description: parsed.data.note,
        metadata: { grantedBy: req.user.claims.email },
      });

      res.json({
        ok: true,
        balanceMicros: granted.balanceMicros,
        balanceUsd: Number((granted.balanceMicros / MICROS_PER_USD).toFixed(4)),
      });
    } catch (err: any) {
      console.error("[Credits] Admin grant error:", err);
      res.status(500).json({ error: err?.message || "Failed to grant credits" });
    }
  });

  // Admin-only live platform model & margin regulator configuration
  app.get("/api/credits/admin/config", isAuthenticated, async (req: any, res: Response) => {
    try {
      if (!isAdminEmail(req.user?.claims?.email)) {
        return res.status(403).json({ error: "Admin access required" });
      }
      const [config] = await Promise.all([
        ensurePlatformCreditConfigLoaded(true),
        getOpenRouterModelCatalog(),
      ]);
      const envDefaults = getEnvDefaultCreditModels();
      const effectiveModels: Record<string, string> = {};
      const livePricing: Record<
        string,
        { promptUsdPer1M: number; completionUsdPer1M: number; contextLength: number | null; verified: boolean }
      > = {};

      for (const [key, defModel] of Object.entries(envDefaults)) {
        const eff = (config.modelOverrides as Record<string, string | undefined>)[key]?.trim() || defModel;
        effectiveModels[key] = eff;
        const live = getCachedOpenRouterPricing(eff);
        livePricing[key] = live
          ? {
              promptUsdPer1M: live.promptUsdPer1M,
              completionUsdPer1M: live.completionUsdPer1M,
              contextLength: live.contextLength,
              verified: true,
            }
          : { promptUsdPer1M: 0, completionUsdPer1M: 0, contextLength: null, verified: false };
      }

      const effectiveMarkup = getCreditsMarkupMultiplier();
      // Net cash kept on smallest pack ($5.00 - 2.9% - $0.30 = $4.555 = 91.1% of face value)
      const smallestPackNetRatio = (5.0 - (5.0 * 0.029 + 0.3)) / 5.0;
      const worstCaseNetMarginPct = Number(((smallestPackNetRatio - 1 / effectiveMarkup) * 100).toFixed(1));

      res.json({
        config,
        envDefaults,
        effectiveModels,
        effectiveMarkupMultiplier: effectiveMarkup,
        effectiveMaxSingleCallRawUsd: getMaxSingleCallRawUsd(),
        minMarkupFloor: 1.35,
        maxMarkupCeiling: 5.0,
        worstCaseNetMarginPct,
        livePricing,
      });
    } catch (err: any) {
      console.error("[Credits] Admin config GET error:", err);
      res.status(500).json({ error: err?.message || "Failed to load admin credit config" });
    }
  });

  app.put("/api/credits/admin/config", isAuthenticated, async (req: any, res: Response) => {
    try {
      if (!isAdminEmail(req.user?.claims?.email)) {
        return res.status(403).json({ error: "Admin access required" });
      }
      const optionalSlug = z.string().max(160).optional();
      const schema = z.object({
        modelOverrides: z
          .object({
            technical_course: optionalSlug,
            technical_fallback: optionalSlug,
            general_course: optionalSlug,
            general_fallback: optionalSlug,
            tutor_balanced: optionalSlug,
            tutor_socratic: optionalSlug,
            tutor_feynman: optionalSlug,
            tutor_direct: optionalSlug,
            tutor_economy: optionalSlug,
            tutor_frontier: optionalSlug,
            code_translate: optionalSlug,
            code_fallback: optionalSlug,
            quiz_distill: optionalSlug,
            tts_economy: optionalSlug,
            tts_expressive: optionalSlug,
            voice_realtime: optionalSlug,
          })
          .default({}),
        markupMultiplier: z.number().min(1.35).max(5.0).nullable().optional(),
        maxSingleCallRawUsd: z.number().min(0.05).max(5.0).nullable().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid admin credit config", details: parsed.error.flatten() });
      }

      const saved = await savePlatformCreditConfig({
        modelOverrides: parsed.data.modelOverrides as PlatformCreditModelOverrides,
        markupMultiplier: parsed.data.markupMultiplier ?? null,
        maxSingleCallRawUsd: parsed.data.maxSingleCallRawUsd ?? null,
        updatedBy: String(req.user.claims.email || req.user.claims.sub),
      });

      res.json({
        ok: true,
        config: saved,
        effectiveMarkupMultiplier: getCreditsMarkupMultiplier(),
        effectiveMaxSingleCallRawUsd: getMaxSingleCallRawUsd(),
      });
    } catch (err: any) {
      console.error("[Credits] Admin config PUT error:", err);
      res.status(500).json({ error: err?.message || "Failed to save admin credit config" });
    }
  });
}
