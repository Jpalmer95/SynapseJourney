import { useQuery, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Settings as SettingsIcon, Brain, Calculator, Code, Beaker, Check, X, User, GraduationCap, Sparkles, Key, Server, Zap, RotateCcw, Loader2, Rss, Plus, Trash2, Star, Edit2, Gift, Trophy, ShoppingCart, ExternalLink, Heart, Copy, Coffee, Wallet, Volume2, Mic, Upload, Cloud, PlugZap, ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogClose } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { AppLayout } from "@/components/app-layout";
import { PasskeySettings } from "@/components/passkey-settings";
import { CreditsWalletCard } from "@/components/credits-wallet-card";
import { AdminCreditsConfigCard } from "@/components/admin-credits-config-card";
import { CareerProfileSettingsCard } from "@/components/career-compass-card";
import { ModelCombobox } from "@/components/model-combobox";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useState, useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import { useTTS } from "@/hooks/use-tts";
import { cn } from "@/lib/utils";

interface CategoryPreference {
  categoryId: number;
  categoryName: string;
  categoryColor: string;
  categoryIcon: string;
  enabled: boolean;
}

interface UserProfile {
  userId?: string;
  ageRange?: string;
  technicalLevel?: string;
  priorExperience?: string[];
  allowTestOut?: boolean;
  huggingFaceToken?: string;
  ollamaUrl?: string;
  lmStudioUrl?: string;
  customOpenaiUrl?: string;
  customOpenaiKey?: string;
  openRouterKey?: string;
  xaiKey?: string;
  geminiKey?: string;
  anthropicKey?: string;
  preferredAiProvider?: string;
  preferredModel?: string;
}

interface CustomFeed {
  id: number;
  userId: string;
  name: string;
  topicIds: number[];
  isDefault: boolean;
  createdAt: string;
}

interface Topic {
  id: number;
  title: string;
  description: string;
  categoryId: number | null;
  difficulty: string;
}

const iconMap: Record<string, typeof Brain> = {
  Brain: Brain,
  Calculator: Calculator,
  Code: Code,
  Beaker: Beaker,
};

const colorMap: Record<string, string> = {
  purple: "bg-purple-500",
  blue: "bg-blue-500",
  green: "bg-green-500",
  orange: "bg-orange-500",
};

const providerNames: Record<string, string> = {
  synapse_credits: "Synapse Prepaid Credits",
  xai_oauth: "xAI Grok Subscription (OAuth)",
  nous_oauth: "Nous Portal Subscription (OAuth)",
  openai_codex: "OpenAI ChatGPT Subscription (Codex)",
  minimax_oauth: "MiniMax Account (OAuth)",
  xai: "xAI (Grok)",
  gemini: "Google Gemini",
  anthropic: "Anthropic (Claude)",
  openrouter: "OpenRouter",
  huggingface: "Hugging Face",
  ollama: "Ollama",
  lmstudio: "LM Studio",
  custom_openai: "OpenAI-compatible",
};

interface OAuthCatalogItem {
  id: string;
  name: string;
  badge: string;
  subscriptionPlans: string;
  flow: "device_code" | "pkce_redirect" | "external_bridge";
  defaultModel: string;
  docsUrl: string;
  description: string;
  policyNote?: string;
}

interface OAuthProviderStatus {
  connected: boolean;
  provider: string;
  tokenPreview?: string;
  accountLabel?: string | null;
  expiresAt?: string | null;
  lastRefresh?: string | null;
  connectedAt?: string | null;
  hasRefreshToken?: boolean;
  reloginRequired?: boolean;
  errorMessage?: string | null;
}

interface ActiveDeviceFlowSession {
  sessionId: string;
  provider: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  pollInterval: number;
}

const ageRanges = [
  { value: "under18", label: "Under 18" },
  { value: "18-24", label: "18-24" },
  { value: "25-34", label: "25-34" },
  { value: "35-44", label: "35-44" },
  { value: "45-54", label: "45-54" },
  { value: "55+", label: "55+" },
];

const technicalLevels = [
  { value: "beginner", label: "Beginner", description: "New to technical topics" },
  { value: "intermediate", label: "Intermediate", description: "Some technical background" },
  { value: "advanced", label: "Advanced", description: "Strong technical foundation" },
  { value: "expert", label: "Expert", description: "Deep expertise in technical fields" },
];

const experienceAreas = [
  "Software Development",
  "Data Science",
  "Physics",
  "Mathematics",
  "Engineering",
  "Biology",
  "Chemistry",
  "Music",
  "Art & Design",
  "Business",
  "Finance",
  "Healthcare",
  "Education",
  "Other Sciences",
];

const DOGE_WALLET = "DQqGoxU66iTj6tHdSMRU61r3Rxhv6e9T8w";

function CopyWalletAddress({ testIdPrefix = "" }: { testIdPrefix?: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(DOGE_WALLET);
      setCopied(true);
      toast({ title: "Copied!", description: "Wallet address copied to clipboard" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Copy failed", description: "Please copy the address manually", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Wallet className="h-4 w-4 shrink-0" />
        <span>Or send directly to DOGE wallet:</span>
      </div>
      <div className="flex items-center gap-2">
        <code className="text-xs flex-1 truncate select-all p-2 rounded-md bg-muted border">{DOGE_WALLET}</code>
        <Button
          variant="outline"
          size="icon"
          onClick={copyAddress}
          data-testid={`${testIdPrefix}copy-wallet-address`}
        >
          {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </div>
  );
}

function BringYourOwnSubscriptionSection({
  preferredAiProvider,
  preferredModel,
  hasChanges,
  isSavingProfile,
  onSelectProvider,
  onChangeModel,
  onSaveProfile,
}: {
  preferredAiProvider?: string;
  preferredModel?: string;
  hasChanges: boolean;
  isSavingProfile: boolean;
  onSelectProvider: (provider: string) => void;
  onChangeModel: (model: string) => void;
  onSaveProfile: () => void;
}) {
  const { toast } = useToast();
  const [activeSession, setActiveSession] = useState<ActiveDeviceFlowSession | null>(null);
  const [startingProvider, setStartingProvider] = useState<string | null>(null);
  const [showPolicyBridges, setShowPolicyBridges] = useState(false);

  const { data: oauthData, isLoading: oauthLoading } = useQuery<{
    catalog: OAuthCatalogItem[];
    statuses: Record<string, OAuthProviderStatus>;
    openRouterConnected: boolean;
    preferredAiProvider: string;
  }>({
    queryKey: ["/api/oauth/providers"],
  });

  // Check URL query params for OpenRouter PKCE callback result
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("oauth_connected");
    const oauthErr = params.get("oauth_error");
    if (connected) {
      toast({
        title: "Subscription Connected",
        description: `Successfully signed in with ${connected === "openrouter" ? "OpenRouter" : connected}.`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/oauth/providers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/profile"] });
      window.history.replaceState({}, "", window.location.pathname);
    } else if (oauthErr) {
      toast({
        title: "OAuth Sign-In Failed",
        description: oauthErr,
        variant: "destructive",
      });
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [toast]);

  // Poll active device-code session until approved/expired/cancelled
  useEffect(() => {
    if (!activeSession) return;
    let cancelled = false;

    const timer = setInterval(async () => {
      if (cancelled) return;
      try {
        const res = await fetch(
          `/api/oauth/${activeSession.provider}/poll/${activeSession.sessionId}?wait=2`,
          { credentials: "include" },
        );
        if (!res.ok) {
          if (res.status === 404) {
            setActiveSession(null);
          }
          return;
        }
        const data = await res.json();
        if (data.status === "approved") {
          setActiveSession(null);
          onSelectProvider(activeSession.provider);
          queryClient.invalidateQueries({ queryKey: ["/api/oauth/providers"] });
          queryClient.invalidateQueries({ queryKey: ["/api/user/profile"] });
          toast({
            title: "Subscription Connected!",
            description: `${providerNames[activeSession.provider] || activeSession.provider} is now active for your courses and AI chat.`,
          });
        } else if (data.status === "denied" || data.status === "expired" || data.status === "error") {
          setActiveSession(null);
          toast({
            title: "Sign-In Ended",
            description: data.errorMessage || `OAuth session ${data.status}.`,
            variant: "destructive",
          });
        } else if (data.status === "cancelled") {
          setActiveSession(null);
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeSession, onSelectProvider, toast]);

  const startDeviceFlow = async (providerId: string) => {
    setStartingProvider(providerId);
    try {
      const res = await apiRequest("POST", `/api/oauth/${providerId}/start`);
      const data = (await res.json()) as ActiveDeviceFlowSession;
      setActiveSession(data);
      // Try opening verification URL in a new tab automatically
      window.open(data.verificationUrl, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      toast({
        title: "Could not start sign-in",
        description: err?.message || "Failed to request device code from provider.",
        variant: "destructive",
      });
    } finally {
      setStartingProvider(null);
    }
  };

  const startOpenRouterPkce = async () => {
    setStartingProvider("openrouter_pkce");
    try {
      const res = await apiRequest("POST", "/api/oauth/openrouter_pkce/start");
      const data = await res.json();
      if (data.authUrl) {
        window.location.href = data.authUrl;
      }
    } catch (err: any) {
      toast({
        title: "OpenRouter OAuth failed",
        description: err?.message || "Could not start OpenRouter PKCE flow.",
        variant: "destructive",
      });
      setStartingProvider(null);
    }
  };

  const cancelDeviceFlow = async () => {
    if (!activeSession) return;
    const sid = activeSession.sessionId;
    setActiveSession(null);
    try {
      await apiRequest("DELETE", `/api/oauth/sessions/${sid}`);
    } catch {
      // ignore
    }
  };

  const disconnectMutation = useMutation({
    mutationFn: async (providerId: string) => {
      await apiRequest("DELETE", `/api/oauth/${providerId}`);
    },
    onSuccess: (_data, providerId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/oauth/providers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/profile"] });
      toast({
        title: "Subscription Disconnected",
        description: `Removed stored credentials for ${providerNames[providerId] || providerId}.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Disconnect failed",
        description: err?.message || "Could not disconnect subscription.",
        variant: "destructive",
      });
    },
  });

  const catalog = oauthData?.catalog || [];
  const statuses = oauthData?.statuses || {};
  const directProviders = catalog.filter((c) => c.flow === "device_code" || c.flow === "pkce_redirect");
  const bridgeProviders = catalog.filter((c) => c.flow === "external_bridge");
  const activeOAuthCatalog = directProviders.find((c) => c.id === preferredAiProvider);

  return (
    <div className="space-y-4 rounded-xl border border-primary/25 bg-primary/5 p-4" data-testid="section-byos-oauth">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-sm sm:text-base">
              Bring Your Own Subscription (Account Sign-In)
            </h3>
            <Badge variant="secondary" className="text-[10px]">
              New · Hermes-style OAuth
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Log in directly with AI subscriptions that support OAuth Device Code or PKCE (SuperGrok, Nous Portal, ChatGPT Plus/Pro Codex, MiniMax, OpenRouter) to generate courses and use AI chat with the plan you already pay for.
          </p>
        </div>
      </div>

      {/* Active Device-Code Modal / Banner */}
      {activeSession && (
        <div
          className="rounded-lg border-2 border-primary bg-background p-4 space-y-3 shadow-sm"
          data-testid="oauth-device-code-box"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span className="font-semibold text-sm">
                Authorize {providerNames[activeSession.provider] || activeSession.provider}
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={cancelDeviceFlow} data-testid="btn-cancel-oauth-flow">
              Cancel
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            1. Open the verification page below in your browser and sign in to your account.
            <br />
            2. Enter or confirm this one-time device code:
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <code
              className="text-lg font-mono font-bold tracking-widest px-3 py-1.5 rounded-md bg-muted border select-all"
              data-testid="text-oauth-user-code"
            >
              {activeSession.userCode}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                navigator.clipboard.writeText(activeSession.userCode);
                toast({ title: "Code copied", description: "Paste it on the provider verification page." });
              }}
              data-testid="btn-copy-oauth-code"
            >
              <Copy className="h-3.5 w-3.5 mr-1.5" />
              Copy Code
            </Button>
            <Button
              size="sm"
              asChild
              data-testid="link-oauth-verification-url"
            >
              <a href={activeSession.verificationUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                Open Verification Page
              </a>
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Waiting for approval in your browser… This page will update automatically as soon as you approve.
          </p>
        </div>
      )}

      {/* Subscription Cards Grid */}
      {oauthLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {directProviders.map((item) => {
            const isPkce = item.flow === "pkce_redirect";
            const status = isPkce
              ? { connected: Boolean(oauthData?.openRouterConnected), provider: "openrouter" }
              : statuses[item.id];
            const isConnected = Boolean(status?.connected);
            const targetProviderId = isPkce ? "openrouter" : item.id;
            const isSelected = preferredAiProvider === targetProviderId && isConnected;
            const isStarting = startingProvider === item.id;

            return (
              <div
                key={item.id}
                className={cn(
                  "rounded-lg border p-3.5 flex flex-col justify-between gap-3 transition-all bg-background/80",
                  isSelected
                    ? "border-primary ring-1 ring-primary/30 bg-primary/5"
                    : isConnected
                      ? "border-green-500/40"
                      : "border-border",
                )}
                data-testid={`card-oauth-${item.id}`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-sm flex items-center gap-1.5 flex-wrap">
                        <span>{item.name}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground">{item.badge}</span>
                    </div>
                    {isConnected ? (
                      <Badge
                        variant="outline"
                        className="border-green-500/50 text-green-600 dark:text-green-400 text-[10px] shrink-0"
                        data-testid={`badge-connected-${item.id}`}
                      >
                        <Check className="h-3 w-3 mr-1" />
                        Connected {status?.tokenPreview ? `(${status.tokenPreview})` : ""}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground shrink-0">
                        Not signed in
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{item.description}</p>
                  {status?.accountLabel && (
                    <p className="text-[11px] text-foreground/80 font-mono">
                      Account: {status.accountLabel}
                    </p>
                  )}
                  {status?.errorMessage && (
                    <p className="text-[11px] text-amber-500">
                      {status.errorMessage}
                    </p>
                  )}
                  {item.policyNote && !isConnected && (
                    <p className="text-[11px] text-muted-foreground/80 italic">{item.policyNote}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap pt-1">
                  {isConnected ? (
                    <>
                      <Button
                        size="sm"
                        variant={isSelected ? "default" : "outline"}
                        className="flex-1 h-8 text-xs"
                        onClick={() => onSelectProvider(targetProviderId)}
                        data-testid={`btn-use-oauth-${item.id}`}
                      >
                        {isSelected ? (
                          <>
                            <Check className="h-3.5 w-3.5 mr-1" />
                            Active Compute
                          </>
                        ) : (
                          "Use This Subscription"
                        )}
                      </Button>
                      {!isPkce && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 text-xs"
                            onClick={() => startDeviceFlow(item.id)}
                            disabled={isStarting}
                            data-testid={`btn-reconnect-oauth-${item.id}`}
                          >
                            Reconnect
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 text-xs text-destructive hover:text-destructive"
                            onClick={() => disconnectMutation.mutate(item.id)}
                            disabled={disconnectMutation.isPending}
                            data-testid={`btn-disconnect-oauth-${item.id}`}
                          >
                            Disconnect
                          </Button>
                        </>
                      )}
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="default"
                      className="w-full h-8 text-xs"
                      onClick={() => (isPkce ? startOpenRouterPkce() : startDeviceFlow(item.id))}
                      disabled={isStarting}
                      data-testid={`btn-signin-oauth-${item.id}`}
                    >
                      {isStarting ? (
                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5 mr-1.5" />
                      )}
                      {isPkce ? "Connect OpenRouter (1-Click)" : `Sign in with ${item.name.split(" ")[0]}`}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Model Override when an OAuth Subscription is active */}
      {activeOAuthCatalog && (
        <div className="p-3 rounded-lg border bg-background/90 space-y-2" data-testid="oauth-active-model-config">
          <Label htmlFor="oauth-model-override" className="text-xs flex items-center justify-between gap-2 flex-wrap">
            <span>
              Active Subscription: <strong>{activeOAuthCatalog.name}</strong> — Model (optional)
            </span>
            <span className="text-muted-foreground font-normal">
              Default: <code>{activeOAuthCatalog.defaultModel}</code>
            </span>
          </Label>
          <div className="flex items-start gap-2">
            <ModelCombobox
              id="oauth-model-override"
              provider={activeOAuthCatalog.id}
              value={preferredModel || ""}
              onChange={(val) => onChangeModel(val)}
              placeholder={activeOAuthCatalog.defaultModel}
              compact
              className="flex-1 min-w-0"
              data-testid="input-oauth-model"
            />
            {hasChanges && (
              <Button onClick={onSaveProfile} disabled={isSavingProfile} size="sm" className="h-8 text-xs shrink-0">
                Save Model
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Provider Policy Transparency Toggle (Claude Pro/Max & Gemini Advanced) */}
      {bridgeProviders.length > 0 && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowPolicyBridges((v) => !v)}
            className="text-xs text-primary hover:underline flex items-center gap-1 font-medium"
            data-testid="btn-toggle-policy-bridges"
          >
            <span>
              {showPolicyBridges ? "Hide" : "Why aren't Claude Pro/Max or Gemini Advanced direct web logins?"}
            </span>
          </button>
          {showPolicyBridges && (
            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5" data-testid="panel-policy-bridges">
              {bridgeProviders.map((b) => (
                <div key={b.id} className="rounded-lg border border-border/80 bg-background/70 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{b.name}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {b.badge}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground text-[11px] leading-relaxed">{b.description}</p>
                  <a
                    href={b.docsUrl}
                    target={b.docsUrl.startsWith("http") ? "_blank" : undefined}
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-primary underline pt-0.5"
                  >
                    <ExternalLink className="h-3 w-3" />
                    {b.id === "claude_bridge" ? "Open Agent & MCP Setup Guide" : "Get Free Google AI Studio Key"}
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function KeysAndSupportSection() {
  const { toast } = useToast();
  const [newToken, setNewToken] = useState<string | null>(null);

  const { data: tokens = [], isLoading: tokensLoading } = useQuery<
    { id: number; name: string; tokenPrefix: string; lastUsedAt: string | null; createdAt: string }[]
  >({
    queryKey: ["/api/learn/tokens"],
  });

  const createToken = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/learn/tokens", { name: "Hermes" });
      return res.json();
    },
    onSuccess: (data) => {
      setNewToken(data.token);
      queryClient.invalidateQueries({ queryKey: ["/api/learn/tokens"] });
      toast({ title: "Token created", description: "Copy it now — it won't be shown again." });
    },
    onError: (err: any) => {
      toast({ title: "Could not create token", description: err?.message, variant: "destructive" });
    },
  });

  const revokeToken = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/learn/tokens/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/learn/tokens"] });
      toast({ title: "Token revoked" });
    },
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <CardTitle>BYOC &amp; BYOS — Bring Your Own Compute or Subscription</CardTitle>
          </div>
          <CardDescription>
            Platform free AI is disabled. Prebuilt courses stay open for everyone.
            Custom goals/quizzes/replans use either (1) your connected AI subscription (Grok, Nous, ChatGPT Codex, MiniMax),
            (2) your own API keys / local models, or (3) Hermes Agent / Claude Code authoring via Personal Access Token or MCP.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>
            <strong className="text-foreground">Option A — Bring Your Own Subscription (OAuth):</strong> sign in directly with SuperGrok / X Premium+, Nous Portal, ChatGPT Plus/Pro (Codex), MiniMax, or OpenRouter in the AI Compute section above.
          </p>
          <p>
            <strong className="text-foreground">Option B — In-app API keys / Local models:</strong> add xAI, Gemini, Anthropic, OpenRouter, Hugging Face, Ollama, or LM Studio.
          </p>
          <p>
            <strong className="text-foreground">Option C — Hermes / Claude Code Bridge:</strong> for subscriptions that prohibit third-party web OAuth (like Claude Pro/Max), generate with your local agent and upload via token or <code>/api/mcp</code>.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Key className="h-5 w-5 text-primary" />
            <CardTitle>Hermes Personal Access Token</CardTitle>
          </div>
          <CardDescription>
            Let Hermes (or any agent) upload authored courses into your account without using Synapse server AI.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button
            onClick={() => createToken.mutate()}
            disabled={createToken.isPending}
            data-testid="button-create-pat"
          >
            {createToken.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Key className="h-4 w-4 mr-2" />}
            Create Hermes token
          </Button>

          {newToken && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2" data-testid="pat-once">
              <p className="text-sm font-medium text-amber-200">Copy now — shown once</p>
              <code className="block text-xs break-all bg-black/30 p-2 rounded">{newToken}</code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard.writeText(newToken);
                  toast({ title: "Copied to clipboard" });
                }}
              >
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                Copy token
              </Button>
              <p className="text-xs text-muted-foreground">
                Save as <code>SYNAPSE_PAT</code> in <code>~/.hermes/.env</code>, then:{" "}
                <code>hermes -s synapse-journey -q "author and upload a goal course for …"</code>
              </p>
            </div>
          )}

          {tokensLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active tokens yet.</p>
          ) : (
            <ul className="space-y-2">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 text-sm border rounded-md px-3 py-2">
                  <div>
                    <span className="font-medium">{t.name}</span>
                    <span className="text-muted-foreground ml-2 font-mono text-xs">{t.tokenPrefix}…</span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => revokeToken.mutate(t.id)}
                    disabled={revokeToken.isPending}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <PasskeySettings />

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <PlugZap className="h-5 w-5 text-cyan-500" />
            <CardTitle>Agentic MCP Server (/api/mcp)</CardTitle>
          </div>
          <CardDescription>
            Connect Hermes Agent, Claude Code, Cursor, or any MCP-compatible personal agent directly to your SynapseJourney knowledge graph, courses, and Open Science lab.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <p className="text-muted-foreground">
            Your agent can search hybrid vectors, read courses, ingest newly authored lessons using its own compute, and submit SOTA bottlenecks or falsifiable hypotheses.
          </p>
          <pre className="p-3 rounded-md bg-black/40 border border-border/60 overflow-x-auto text-[11px] font-mono text-foreground/90">
{`# Endpoint: POST https://synapsejourney.org/api/mcp
# Header:   Authorization: Bearer sj_<your_personal_access_token>
# Tools:    synapse.search_knowledge, synapse.get_course, synapse.ingest_course,
#           synapse.list_sota_bottlenecks, synapse.propose_sota_bottleneck,
#           synapse.submit_hypothesis, synapse.get_3d_map`}
          </pre>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Heart className="h-5 w-5 text-red-500" />
            <CardTitle>Support the Builder</CardTitle>
          </div>
          <CardDescription>
            Optional donations keep SynapseJourney open — never required for access.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button variant="outline" asChild className="w-full gap-2">
            <a
              href="https://buymeacoffee.com/jkorstad"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="link-settings-bmac-support"
            >
              <Coffee className="h-4 w-4" />
              Buy Me a Coffee
            </a>
          </Button>
          <Button variant="outline" asChild className="w-full gap-2">
            <a
              href="https://mydoge.com/JonK"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="link-settings-doge-support"
            >
              <ExternalLink className="h-4 w-4" />
              Support with Dogecoin
            </a>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export default function SettingsPage() {
  const { toast } = useToast();
  
  const { data: preferences, isLoading: prefsLoading } = useQuery<CategoryPreference[]>({
    queryKey: ["/api/user/preferences"],
  });

  const { data: profile, isLoading: profileLoading } = useQuery<UserProfile>({
    queryKey: ["/api/user/profile"],
  });

  const { data: customFeeds, isLoading: feedsLoading } = useQuery<CustomFeed[]>({
    queryKey: ["/api/custom-feeds"],
  });

  const { data: allTopics } = useQuery<Topic[]>({
    queryKey: ["/api/topics"],
  });

  const [localProfile, setLocalProfile] = useState<UserProfile>({});
  const [hasChanges, setHasChanges] = useState(false);
  const [showAdditionalCompute, setShowAdditionalCompute] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get("oauth_connected") || params.get("oauth_error"));
  });
  const additionalComputeRef = useRef<HTMLDivElement>(null);

  const { data: oauthSummary } = useQuery<{
    statuses: Record<string, OAuthProviderStatus>;
    openRouterConnected: boolean;
  }>({
    queryKey: ["/api/oauth/providers"],
  });

  const connectedOAuthCount =
    Object.values(oauthSummary?.statuses || {}).filter((s) => s?.connected).length +
    (oauthSummary?.openRouterConnected ? 1 : 0);

  const hasCustomByocConfigured = Boolean(
    connectedOAuthCount > 0 ||
      localProfile.xaiKey ||
      localProfile.geminiKey ||
      localProfile.anthropicKey ||
      localProfile.openRouterKey ||
      localProfile.huggingFaceToken ||
      localProfile.ollamaUrl ||
      localProfile.lmStudioUrl ||
      localProfile.customOpenaiUrl,
  );

  const modelComboboxCredentials = {
    huggingFaceToken: localProfile.huggingFaceToken,
    ollamaUrl: localProfile.ollamaUrl,
    lmStudioUrl: localProfile.lmStudioUrl,
    customOpenaiUrl: localProfile.customOpenaiUrl,
    customOpenaiKey: localProfile.customOpenaiKey,
    openRouterKey: localProfile.openRouterKey,
    xaiKey: localProfile.xaiKey,
    geminiKey: localProfile.geminiKey,
    anthropicKey: localProfile.anthropicKey,
  };

  const { data: ttsSettings, isLoading: ttsLoading } = useQuery<{ voicePreset: string; hasReferenceAudio: boolean; playbackSpeed: number; qwenMode?: string; qwenStyleInstruction?: string | null; qwenVoiceDescription?: string | null; refText?: string | null }>({
    queryKey: ["/api/tts/settings"],
    staleTime: 30000,
    retry: false,
  });

  const { setServerVoicePreset: syncContextPreset, setRate: syncContextRate } = useTTS();

  const [localVoicePreset, setLocalVoicePreset] = useState<string>("kokoro");
  const [localSpeed, setLocalSpeed] = useState<number>(1.0);
  const [ttsUploading, setTtsUploading] = useState(false);
  const [ttsUploadStatus, setTtsUploadStatus] = useState<"idle" | "success" | "error">("idle");
  const ttsFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ttsSettings) {
      const raw = ttsSettings.voicePreset || "kokoro";
      const legacyQwen = new Set(["aria", "nova", "echo", "onyx", "fable", "shimmer", "lyra", "sage", "orion"]);
      setLocalVoicePreset(legacyQwen.has(raw) ? "qwen" : raw);
      setLocalSpeed(ttsSettings.playbackSpeed || 1.0);
    }
  }, [ttsSettings]);

  const setPresetMutation = useMutation({
    mutationFn: async (preset: string) => {
      await syncContextPreset(preset);
      return apiRequest("PUT", "/api/tts/settings", { voicePreset: preset, playbackSpeed: localSpeed });
    },
    onSuccess: (_data, preset) => {
      setLocalVoicePreset(preset);
      queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
      const engineName = preset === "kokoro" ? "Kokoro (Offline)" : preset === "qwen" ? "Qwen Cloud" : preset === "custom" ? "Custom Voice" : "Browser TTS";
      toast({ title: "Voice updated", description: `Default engine set to ${engineName}.` });
    },
    onError: () => toast({ title: "Error", description: "Failed to save voice preference.", variant: "destructive" }),
  });

  const setSpeedMutation = useMutation({
    mutationFn: async (speed: number) => {
      syncContextRate(speed);
      return apiRequest("PUT", "/api/tts/settings", { playbackSpeed: speed });
    },
    onSuccess: (_data, speed) => {
      setLocalSpeed(speed);
      queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
    },
  });

  const handleTtsVoiceUpload = async (file: File) => {
    if (!file) return;
    setTtsUploading(true);
    setTtsUploadStatus("idle");
    try {
      const reader = new FileReader();
      const base64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const mimeType = file.type || "audio/wav";
      const res = await fetch("/api/tts/voice-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ audioBase64: base64, mimeType }),
      });
      if (res.ok) {
        setTtsUploadStatus("success");
        setLocalVoicePreset("custom");
        queryClient.invalidateQueries({ queryKey: ["/api/tts/settings"] });
        toast({ title: "Voice uploaded", description: "Your custom voice has been saved as your default." });
      } else {
        setTtsUploadStatus("error");
        toast({ title: "Upload failed", description: "Could not process voice sample.", variant: "destructive" });
      }
    } catch {
      setTtsUploadStatus("error");
      toast({ title: "Upload failed", description: "Could not read the audio file.", variant: "destructive" });
    } finally {
      setTtsUploading(false);
    }
  };

  const [showFeedDialog, setShowFeedDialog] = useState(false);
  const [editingFeed, setEditingFeed] = useState<CustomFeed | null>(null);
  const [feedName, setFeedName] = useState("");
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);

  useEffect(() => {
    if (profile) {
      setLocalProfile(profile);
      setHasChanges(false);
    }
  }, [profile]);

  const toggleMutation = useMutation({
    mutationFn: async ({ categoryId, enabled }: { categoryId: number; enabled: boolean }) => {
      return apiRequest("POST", "/api/user/preferences", { categoryId, enabled });
    },
    onMutate: async ({ categoryId, enabled }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/user/preferences"] });
      const previous = queryClient.getQueryData<CategoryPreference[]>(["/api/user/preferences"]);
      
      queryClient.setQueryData<CategoryPreference[]>(["/api/user/preferences"], (old) =>
        old?.map((p) => (p.categoryId === categoryId ? { ...p, enabled } : p))
      );
      
      return { previous };
    },
    onError: (err, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["/api/user/preferences"], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user/preferences"] });
      queryClient.invalidateQueries({ queryKey: ["/api/feed/personalized"] });
    },
  });

  // Only the fields this endpoint accepts may be sent. The GET response also
  // carries ttsReferenceAudio (hundreds of KB of base64) and bookkeeping columns;
  // echoing those back blew past the 100kb JSON limit and 413'd every save.
  const toProfilePayload = (data: Partial<UserProfile>) => {
    const keys: (keyof UserProfile)[] = [
      "ageRange",
      "technicalLevel",
      "priorExperience",
      "allowTestOut",
      "huggingFaceToken",
      "ollamaUrl",
      "lmStudioUrl",
      "customOpenaiUrl",
      "customOpenaiKey",
      "openRouterKey",
      "xaiKey",
      "anthropicKey",
      "geminiKey",
      "preferredAiProvider",
      "preferredModel",
    ];
    const payload: Record<string, unknown> = {};
    for (const key of keys) {
      if (data[key] !== undefined) payload[key] = data[key];
    }
    return payload;
  };

  const profileMutation = useMutation({
    mutationFn: async (data: Partial<UserProfile>) => {
      return apiRequest("POST", "/api/user/profile", toProfilePayload(data));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user/profile"] });
      setHasChanges(false);
      toast({
        title: "Profile Updated",
        description: "Your learning profile has been saved.",
      });
    },
    onError: (err: any) => {
      toast({
        title: "Error",
        description: err?.message
          ? `Failed to save profile: ${err.message}`
          : "Failed to save profile. Please try again.",
        variant: "destructive",
      });
    },
  });

  const updateLocalProfile = (updates: Partial<UserProfile>) => {
    setLocalProfile(prev => ({ ...prev, ...updates }));
    setHasChanges(true);
  };

  const toggleExperience = (area: string) => {
    const current = localProfile.priorExperience || [];
    const updated = current.includes(area)
      ? current.filter(a => a !== area)
      : [...current, area];
    updateLocalProfile({ priorExperience: updated });
  };

  const saveProfile = () => {
    profileMutation.mutate(localProfile);
  };

  const [testResult, setTestResult] = useState<{ ok: boolean; provider?: string; latencyMs?: number; message?: string; detail?: string } | null>(null);

  const testConnection = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/ai/test-connection", {
        preferredAiProvider: localProfile.preferredAiProvider,
        preferredModel: localProfile.preferredModel,
        huggingFaceToken: localProfile.huggingFaceToken,
        ollamaUrl: localProfile.ollamaUrl,
        lmStudioUrl: localProfile.lmStudioUrl,
        customOpenaiUrl: localProfile.customOpenaiUrl,
        customOpenaiKey: localProfile.customOpenaiKey,
        openRouterKey: localProfile.openRouterKey,
        xaiKey: localProfile.xaiKey,
        geminiKey: localProfile.geminiKey,
        anthropicKey: localProfile.anthropicKey,
      });
      return res.json() as Promise<{ ok: boolean; provider?: string; latencyMs?: number; message?: string; detail?: string }>;
    },
    onSuccess: (data) => {
      setTestResult(data);
    },
    onError: (err: any) => {
      setTestResult({ ok: false, message: err?.message || "Test failed." });
    },
  });

  const enabledCount = preferences?.filter((p) => p.enabled).length || 0;

  const resetDefaultsMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/user/reset-defaults");
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/user/preferences"] });
      queryClient.invalidateQueries({ queryKey: ["/api/feed/personalized"] });
      queryClient.invalidateQueries({ queryKey: ["/api/feed"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/pathways"] });
      toast({
        title: "Settings Reset",
        description: `All ${data.enabledCategories} categories have been enabled and you've been enrolled in ${data.enrolledPathways} pathways.`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to reset settings. Please try again.",
        variant: "destructive",
      });
    },
  });

  const createFeedMutation = useMutation({
    mutationFn: async (data: { name: string; topicIds: number[]; isDefault?: boolean }) => {
      const res = await apiRequest("POST", "/api/custom-feeds", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-feeds"] });
      setShowFeedDialog(false);
      resetFeedForm();
      toast({
        title: "Feed Created",
        description: "Your custom feed has been created.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to create feed. Please try again.",
        variant: "destructive",
      });
    },
  });

  const updateFeedMutation = useMutation({
    mutationFn: async ({ id, ...data }: { id: number; name?: string; topicIds?: number[]; isDefault?: boolean }) => {
      const res = await apiRequest("PATCH", `/api/custom-feeds/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-feeds"] });
      setShowFeedDialog(false);
      resetFeedForm();
      toast({
        title: "Feed Updated",
        description: "Your custom feed has been updated.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update feed. Please try again.",
        variant: "destructive",
      });
    },
  });

  const deleteFeedMutation = useMutation({
    mutationFn: async (feedId: number) => {
      const res = await apiRequest("DELETE", `/api/custom-feeds/${feedId}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-feeds"] });
      toast({
        title: "Feed Deleted",
        description: "Your custom feed has been deleted.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete feed. Please try again.",
        variant: "destructive",
      });
    },
  });

  const setDefaultFeedMutation = useMutation({
    mutationFn: async (feedId: number | null) => {
      if (feedId === null) {
        const res = await apiRequest("POST", "/api/custom-feeds/clear-default");
        return res.json();
      } else {
        const res = await apiRequest("POST", `/api/custom-feeds/${feedId}/set-default`);
        return res.json();
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-feeds"] });
      queryClient.invalidateQueries({ queryKey: ["/api/feed/personalized"] });
      toast({
        title: "Default Feed Updated",
        description: "Your home feed has been updated.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update default feed. Please try again.",
        variant: "destructive",
      });
    },
  });

  const resetFeedForm = () => {
    setEditingFeed(null);
    setFeedName("");
    setSelectedTopicIds([]);
  };

  const openCreateDialog = () => {
    resetFeedForm();
    setShowFeedDialog(true);
  };

  const openEditDialog = (feed: CustomFeed) => {
    setEditingFeed(feed);
    setFeedName(feed.name);
    setSelectedTopicIds(feed.topicIds);
    setShowFeedDialog(true);
  };

  const handleSaveFeed = () => {
    if (!feedName.trim() || selectedTopicIds.length === 0) return;
    
    if (editingFeed) {
      updateFeedMutation.mutate({
        id: editingFeed.id,
        name: feedName,
        topicIds: selectedTopicIds,
      });
    } else {
      createFeedMutation.mutate({
        name: feedName,
        topicIds: selectedTopicIds,
      });
    }
  };

  const toggleTopicSelection = (topicId: number) => {
    setSelectedTopicIds(prev =>
      prev.includes(topicId)
        ? prev.filter(id => id !== topicId)
        : [...prev, topicId]
    );
  };

  return (
    <AppLayout mobileTitle="Settings">
      <div className="max-w-2xl mx-auto px-4 py-8">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-8"
          >
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-md bg-primary/10">
                <SettingsIcon className="h-6 w-6 text-primary" />
              </div>
              <h1 className="text-2xl md:text-3xl font-bold">Settings</h1>
            </div>
            <p className="text-muted-foreground">
              Customize your learning experience and personalize lesson content.
            </p>
          </motion.div>

          {/* User Profile Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="mb-6"
          >
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <User className="h-5 w-5 text-primary" />
                  <CardTitle>Your Learning Profile</CardTitle>
                </div>
                <CardDescription>
                  Help us personalize lesson content to your background and experience
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {profileLoading ? (
                  <div className="space-y-4">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-20 w-full" />
                  </div>
                ) : (
                  <>
                    {/* Age Range */}
                    <div className="space-y-2">
                      <Label htmlFor="age-range">Age Range</Label>
                      <Select
                        value={localProfile.ageRange || ""}
                        onValueChange={(value) => updateLocalProfile({ ageRange: value })}
                      >
                        <SelectTrigger id="age-range" data-testid="select-age-range">
                          <SelectValue placeholder="Select your age range" />
                        </SelectTrigger>
                        <SelectContent>
                          {ageRanges.map((range) => (
                            <SelectItem key={range.value} value={range.value}>
                              {range.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Technical Level */}
                    <div className="space-y-2">
                      <Label>Technical Level</Label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {technicalLevels.map((level) => (
                          <Button
                            key={level.value}
                            variant={localProfile.technicalLevel === level.value ? "default" : "outline"}
                            className="h-auto py-3 px-4 flex-col items-start text-left whitespace-normal break-words"
                            onClick={() => updateLocalProfile({ technicalLevel: level.value })}
                            data-testid={`btn-level-${level.value}`}
                          >
                            <span className="font-medium">{level.label}</span>
                            <span className="text-xs opacity-70 leading-tight">{level.description}</span>
                          </Button>
                        ))}
                      </div>
                    </div>

                    {/* Prior Experience */}
                    <div className="space-y-2">
                      <Label>Prior Experience (select all that apply)</Label>
                      <div className="flex flex-wrap gap-2">
                        {experienceAreas.map((area) => (
                          <Badge
                            key={area}
                            variant={localProfile.priorExperience?.includes(area) ? "default" : "outline"}
                            className="cursor-pointer"
                            onClick={() => toggleExperience(area)}
                            data-testid={`badge-exp-${area.toLowerCase().replace(/\s+/g, "-")}`}
                          >
                            {area}
                          </Badge>
                        ))}
                      </div>
                    </div>

                    {hasChanges && (
                      <Button 
                        onClick={saveProfile} 
                        disabled={profileMutation.isPending}
                        className="w-full"
                        data-testid="btn-save-profile"
                      >
                        {profileMutation.isPending ? "Saving..." : "Save Profile"}
                      </Button>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Career Compass, Passions & Resume Context */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 }}
            className="mb-6"
          >
            <CareerProfileSettingsCard />
          </motion.div>

          {/* Learning Preferences Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mb-6"
          >
            <Card className="mb-6">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-primary" />
                  <CardTitle>Synaptodendrogenesis</CardTitle>
                </div>
                <CardDescription>
                  The essence of your journey in Synapse.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground italic">
                  "The simultaneous proliferation of neural branches (dendrites) and the formation of new connection points (synapses), resulting in a denser and more complex neural network."
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <GraduationCap className="h-5 w-5 text-primary" />
                  <CardTitle>Learning Preferences</CardTitle>
                </div>
                <CardDescription>
                  Customize how you progress through courses
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Test Out Option */}
                <div className="flex items-center justify-between p-4 rounded-lg border">
                  <div className="space-y-1">
                    <p className="font-medium">Allow Test Out</p>
                    <p className="text-sm text-muted-foreground">
                      Skip basic/intermediate courses by passing all quizzes
                    </p>
                  </div>
                  <Switch
                    checked={localProfile.allowTestOut || false}
                    onCheckedChange={(checked) => {
                      updateLocalProfile({ allowTestOut: checked });
                      profileMutation.mutate({ ...localProfile, allowTestOut: checked });
                    }}
                    data-testid="switch-test-out"
                  />
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* Voice & Audio Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.13 }}
            className="mb-6"
          >
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Volume2 className="h-5 w-5 text-primary" />
                  <CardTitle>Voice &amp; Audio</CardTitle>
                </div>
                <CardDescription>
                  Choose a default TTS engine for lesson narration. Your selection is saved and applied to every lesson automatically.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {ttsLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : (
                  <>
                    {/* TTS Engine Selection */}
                    <div className="space-y-2">
                      <Label>TTS Engine</Label>
                      <p className="text-xs text-muted-foreground">
                        Choose your default text-to-speech engine. Fine-tune the voice inside the Listen button on each lesson.
                      </p>
                      <div className="grid grid-cols-1 gap-2 mt-2">
                        {[
                          {
                            id: "kokoro",
                            label: "Kokoro",
                            description: "Local WebGPU/WASM model — offline, no token needed",
                            icon: <Zap className="h-4 w-4 text-emerald-500" />,
                            badge: <span className="text-[10px] px-1 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 font-medium">Offline</span>,
                          },
                          {
                            id: "browser",
                            label: "Browser TTS",
                            description: "Device speech engine — quality depends on your OS",
                            icon: <Volume2 className="h-4 w-4 text-muted-foreground" />,
                            badge: null,
                          },
                          {
                            id: "qwen",
                            label: "Qwen Cloud",
                            description: "Hugging Face ZeroGPU — high quality; optional HF token improves reliability",
                            icon: <Cloud className="h-4 w-4 text-blue-500" />,
                            badge: <span className="text-[10px] px-1 py-0.5 rounded bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-medium">Pro</span>,
                          },
                        ].map(engine => (
                          <button
                            key={engine.id}
                            onClick={() => setPresetMutation.mutate(engine.id)}
                            disabled={setPresetMutation.isPending}
                            className={cn(
                              "flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                              (localVoicePreset === engine.id || (engine.id === "qwen" && localVoicePreset === "custom"))
                                ? "border-primary bg-primary/10"
                                : "border-border hover:border-primary/50 hover:bg-muted/50"
                            )}
                            data-testid={`button-settings-voice-${engine.id}`}
                          >
                            <div className="shrink-0">{engine.icon}</div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sm">{engine.label}</span>
                                {engine.badge}
                              </div>
                              <span className="text-xs text-muted-foreground leading-tight">{engine.description}</span>
                            </div>
                            {(localVoicePreset === engine.id || (engine.id === "qwen" && localVoicePreset === "custom")) && (
                              <Check className="h-3.5 w-3.5 text-primary shrink-0" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Custom Voice Clone */}
                    <div className="space-y-2">
                      <Label className="flex items-center gap-2">
                        <Mic className="h-4 w-4" />
                        Custom Voice Clone
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Upload a voice sample (up to 30 seconds) to clone it. Supported: WAV, MP3, M4A (max 2MB).
                      </p>
                      <div
                        className={cn(
                          "border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-colors",
                          ttsUploading ? "opacity-50 pointer-events-none" : "hover:border-primary/50 hover:bg-muted/30"
                        )}
                        onClick={() => ttsFileRef.current?.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          const f = e.dataTransfer.files[0];
                          if (f) handleTtsVoiceUpload(f);
                        }}
                        data-testid="dropzone-settings-voice-upload"
                      >
                        <input
                          ref={ttsFileRef}
                          type="file"
                          accept="audio/wav,audio/mp3,audio/mpeg,audio/m4a,audio/x-m4a"
                          className="hidden"
                          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleTtsVoiceUpload(f); }}
                          data-testid="input-settings-voice-file"
                        />
                        {ttsUploading ? (
                          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Uploading voice sample...
                          </div>
                        ) : ttsUploadStatus === "success" || (localVoicePreset === "custom" && ttsSettings?.hasReferenceAudio) ? (
                          <div className="flex items-center justify-center gap-2 text-sm text-green-600 dark:text-green-400">
                            <Check className="h-4 w-4" />
                            Custom voice active — click to replace
                          </div>
                        ) : (
                          <div className="flex flex-col items-center gap-1.5">
                            <Upload className="h-5 w-5 text-muted-foreground" />
                            <span className="text-sm text-muted-foreground">Click or drag to upload voice sample</span>
                          </div>
                        )}
                      </div>
                      {ttsUploadStatus === "error" && (
                        <p className="text-xs text-red-500">Upload failed. Please try a shorter WAV or MP3 file.</p>
                      )}
                    </div>

                    {/* Playback Speed */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <Label>Playback Speed</Label>
                        <span className="text-sm font-medium text-muted-foreground" data-testid="text-settings-tts-speed">{localSpeed.toFixed(1)}×</span>
                      </div>
                      <Slider
                        min={0.5}
                        max={3}
                        step={0.1}
                        value={[localSpeed]}
                        onValueChange={([v]) => setLocalSpeed(v)}
                        onValueCommit={([v]) => setSpeedMutation.mutate(v)}
                        className="w-full"
                        data-testid="slider-settings-tts-speed"
                      />
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>0.5×</span>
                        <span>1×</span>
                        <span>2×</span>
                        <span>3×</span>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* 1. Primary Option: Synapse Prepaid Credits Wallet (Zero-Setup Pay-As-You-Go) */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.14 }}
            className="mb-4"
          >
            <CreditsWalletCard
              activeProvider={localProfile.preferredAiProvider}
              activeProviderLabel={
                localProfile.preferredAiProvider
                  ? providerNames[localProfile.preferredAiProvider] || localProfile.preferredAiProvider
                  : undefined
              }
              hasCustomByocConfigured={hasCustomByocConfigured}
              isSwitchingProvider={profileMutation.isPending}
              onUseCredits={() => {
                updateLocalProfile({ preferredAiProvider: "synapse_credits" });
                profileMutation.mutate({ ...localProfile, preferredAiProvider: "synapse_credits" });
              }}
              onOpenAdditionalConfig={() => {
                setShowAdditionalCompute(true);
                window.setTimeout(() => {
                  additionalComputeRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 60);
              }}
            />
          </motion.div>

          {/* 2. Expandable Additional Configurations: BYOS (OAuth Subscriptions) & BYOC (API Keys / Local Inference) */}
          <motion.div
            ref={additionalComputeRef}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
            className="mb-4"
          >
            <Card data-testid="card-additional-compute-configs">
              <CardHeader className={showAdditionalCompute ? "pb-4" : "py-4"}>
                <button
                  type="button"
                  onClick={() => setShowAdditionalCompute((v) => !v)}
                  className="w-full flex items-center justify-between gap-3 text-left"
                  data-testid="btn-toggle-additional-compute"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <SlidersHorizontal className="h-4 w-4 text-primary shrink-0" />
                      <CardTitle className="text-base">
                        Additional Configurations — Bring Your Own AI (BYOC / BYOS)
                      </CardTitle>
                      {hasCustomByocConfigured ? (
                        <Badge variant="outline" className="text-[10px] border-green-500/40 text-green-600 dark:text-green-400">
                          {localProfile.preferredAiProvider && localProfile.preferredAiProvider !== "synapse_credits" && localProfile.preferredAiProvider !== "openai"
                            ? `Active: ${providerNames[localProfile.preferredAiProvider] || localProfile.preferredAiProvider}`
                            : `${connectedOAuthCount > 0 ? `${connectedOAuthCount} subscription(s)` : "Custom key/server"} configured`}
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="text-[10px]">
                          Optional · $0 Platform Cost
                        </Badge>
                      )}
                    </div>
                    <CardDescription className="text-xs">
                      Connect a paid AI subscription you already own (SuperGrok, Nous Portal, ChatGPT Codex, MiniMax, OpenRouter) or bring your own API key / local model (Ollama, LM Studio, vLLM, Gemini free tier).
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                    <span className="hidden sm:inline">{showAdditionalCompute ? "Hide" : "Configure"}</span>
                    {showAdditionalCompute ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </div>
                </button>
              </CardHeader>

              {showAdditionalCompute && (
              <CardContent className="space-y-6 pt-0">
                {/* Bring Your Own Subscription (OAuth Device Code & PKCE) */}
                <BringYourOwnSubscriptionSection
                  preferredAiProvider={localProfile.preferredAiProvider}
                  preferredModel={localProfile.preferredModel}
                  hasChanges={hasChanges}
                  isSavingProfile={profileMutation.isPending}
                  onSelectProvider={(provider) => {
                    updateLocalProfile({ preferredAiProvider: provider });
                    profileMutation.mutate({ ...localProfile, preferredAiProvider: provider });
                  }}
                  onChangeModel={( preferredModel ) => updateLocalProfile({ preferredModel })}
                  onSaveProfile={saveProfile}
                />

                {/* AI Provider Selection (API Keys & Local Servers) */}
                <div className="space-y-2">
                  <Label>Or Select an API Key / Local Server Provider (BYOK / Local)</Label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Button
                      variant={localProfile.preferredAiProvider === "xai" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "xai" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "xai" });
                      }}
                      data-testid="btn-provider-xai"
                    >
                      <Sparkles className="h-4 w-4 mb-1" />
                      <span className="font-medium">xAI (Grok)</span>
                      <span className="text-xs opacity-70">Fast Reasoning</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "gemini" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "gemini" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "gemini" });
                      }}
                      data-testid="btn-provider-gemini"
                    >
                      <Zap className="h-4 w-4 mb-1" />
                      <span className="font-medium">Google Gemini</span>
                      <span className="text-xs opacity-70">Free / Paid API</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "anthropic" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "anthropic" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "anthropic" });
                      }}
                      data-testid="btn-provider-anthropic"
                    >
                      <Brain className="h-4 w-4 mb-1" />
                      <span className="font-medium">Anthropic</span>
                      <span className="text-xs opacity-70">Claude Sonnet/Opus</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "openrouter" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "openrouter" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "openrouter" });
                      }}
                      data-testid="btn-provider-openrouter"
                    >
                      <Zap className="h-4 w-4 mb-1" />
                      <span className="font-medium">OpenRouter</span>
                      <span className="text-xs opacity-70">200+ Models</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "huggingface" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "huggingface" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "huggingface" });
                      }}
                      data-testid="btn-provider-huggingface"
                    >
                      <Zap className="h-4 w-4 mb-1" />
                      <span className="font-medium">Hugging Face</span>
                      <span className="text-xs opacity-70">Inference API</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "ollama" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "ollama" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "ollama" });
                      }}
                      data-testid="btn-provider-ollama"
                    >
                      <Server className="h-4 w-4 mb-1" />
                      <span className="font-medium">Ollama</span>
                      <span className="text-xs opacity-70">Local / Free</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "lmstudio" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "lmstudio" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "lmstudio" });
                      }}
                      data-testid="btn-provider-lmstudio"
                    >
                      <Server className="h-4 w-4 mb-1" />
                      <span className="font-medium">LM Studio</span>
                      <span className="text-xs opacity-70">Local GUI</span>
                    </Button>
                    <Button
                      variant={localProfile.preferredAiProvider === "custom_openai" ? "default" : "outline"}
                      className="h-auto py-3 flex-col"
                      onClick={() => {
                        updateLocalProfile({ preferredAiProvider: "custom_openai" });
                        profileMutation.mutate({ ...localProfile, preferredAiProvider: "custom_openai" });
                      }}
                      data-testid="btn-provider-custom-openai"
                    >
                      <Server className="h-4 w-4 mb-1" />
                      <span className="font-medium">OpenAI-Compat</span>
                      <span className="text-xs opacity-70">vLLM / llama.cpp</span>
                    </Button>
                  </div>
                </div>

                {/* xAI Configuration */}
                {localProfile.preferredAiProvider === "xai" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="xai-key" className="flex items-center gap-2">
                      <Key className="h-4 w-4" />
                      xAI (Grok) API Key
                    </Label>
                    <Input
                      id="xai-key"
                      type="password"
                      placeholder="xai-..."
                      value={localProfile.xaiKey || ""}
                      onChange={(e) => updateLocalProfile({ xaiKey: e.target.value })}
                      data-testid="input-xai-key"
                    />
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="xai-model">Model (search verified or enter custom)</Label>
                      <ModelCombobox
                        id="xai-model"
                        provider="xai"
                        placeholder="grok-3-mini"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-xai-model"
                      />
                    </div>
                    {hasChanges && (
                      <Button onClick={saveProfile} disabled={profileMutation.isPending} size="sm" className="mt-2">
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* Google Gemini Configuration */}
                {localProfile.preferredAiProvider === "gemini" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="gemini-key" className="flex items-center gap-2">
                      <Key className="h-4 w-4" />
                      Google Gemini API Key
                    </Label>
                    <Input
                      id="gemini-key"
                      type="password"
                      placeholder="AIza..."
                      value={localProfile.geminiKey || ""}
                      onChange={(e) => updateLocalProfile({ geminiKey: e.target.value })}
                      data-testid="input-gemini-key"
                    />
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="gemini-model">Model (search verified or enter custom)</Label>
                      <ModelCombobox
                        id="gemini-model"
                        provider="gemini"
                        placeholder="gemini-2.5-flash"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-gemini-model"
                      />
                    </div>
                    {hasChanges && (
                      <Button onClick={saveProfile} disabled={profileMutation.isPending} size="sm" className="mt-2">
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* Anthropic Configuration */}
                {localProfile.preferredAiProvider === "anthropic" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="anthropic-key" className="flex items-center gap-2">
                      <Key className="h-4 w-4" />
                      Anthropic (Claude) API Key
                    </Label>
                    <Input
                      id="anthropic-key"
                      type="password"
                      placeholder="sk-ant-..."
                      value={localProfile.anthropicKey || ""}
                      onChange={(e) => updateLocalProfile({ anthropicKey: e.target.value })}
                      data-testid="input-anthropic-key"
                    />
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="anthropic-model">Model (search verified or enter custom)</Label>
                      <ModelCombobox
                        id="anthropic-model"
                        provider="anthropic"
                        placeholder="claude-sonnet-4-20250514"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-anthropic-model"
                      />
                    </div>
                    {hasChanges && (
                      <Button onClick={saveProfile} disabled={profileMutation.isPending} size="sm" className="mt-2">
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* Hugging Face Token — used for both AI chat (HF models) and Qwen Cloud TTS */}
                {(localProfile.preferredAiProvider === "huggingface" || localVoicePreset === "qwen" || localVoicePreset === "custom") && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="hf-token" className="flex items-center gap-2">
                      <Key className="h-4 w-4" />
                      Hugging Face Access Token
                      {(localVoicePreset === "qwen" || localVoicePreset === "custom") && (
                        <span className="text-xs text-muted-foreground font-normal ml-1">· recommended for Qwen Cloud TTS</span>
                      )}
                    </Label>
                    <Input
                      id="hf-token"
                      type="password"
                      placeholder="hf_..."
                      value={localProfile.huggingFaceToken || ""}
                      onChange={(e) => updateLocalProfile({ huggingFaceToken: e.target.value })}
                      data-testid="input-hf-token"
                    />
                    <p className="text-xs text-muted-foreground">
                      Get your free token at{" "}
                      <a 
                        href="https://huggingface.co/settings/tokens" 
                        target="_blank" 
                        rel="noopener noreferrer"
                        className="text-primary underline"
                      >
                        huggingface.co/settings/tokens
                      </a>
                    </p>
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="hf-model">Model (search curated or enter custom)</Label>
                      <ModelCombobox
                        id="hf-model"
                        provider="huggingface"
                        placeholder="meta-llama/Llama-3.3-70B-Instruct"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-hf-model"
                      />
                    </div>
                    {hasChanges && (
                      <Button 
                        onClick={saveProfile} 
                        disabled={profileMutation.isPending}
                        size="sm"
                        className="mt-2"
                        data-testid="btn-save-hf-token"
                      >
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* Ollama Configuration */}
                {localProfile.preferredAiProvider === "ollama" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="ollama-url" className="flex items-center gap-2">
                      <Server className="h-4 w-4" />
                      Ollama Server URL
                    </Label>
                    <Input
                      id="ollama-url"
                      placeholder="http://localhost:11434"
                      value={localProfile.ollamaUrl || ""}
                      onChange={(e) => updateLocalProfile({ ollamaUrl: e.target.value })}
                      data-testid="input-ollama-url"
                    />
                    <p className="text-xs text-muted-foreground">
                      Run Ollama locally and enter your server URL — click Models below to detect installed tags automatically.
                    </p>
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="ollama-model">Model Name (detect local or enter custom)</Label>
                      <ModelCombobox
                        id="ollama-model"
                        provider="ollama"
                        placeholder="llama3.2"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-ollama-model"
                      />
                    </div>
                    {hasChanges && (
                      <Button 
                        onClick={saveProfile} 
                        disabled={profileMutation.isPending}
                        size="sm"
                        className="mt-2"
                        data-testid="btn-save-ollama"
                      >
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* LM Studio Configuration */}
                {localProfile.preferredAiProvider === "lmstudio" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="lmstudio-url" className="flex items-center gap-2">
                      <Server className="h-4 w-4" />
                      LM Studio Server URL
                    </Label>
                    <Input
                      id="lmstudio-url"
                      placeholder="http://localhost:1234/v1"
                      value={localProfile.lmStudioUrl || ""}
                      onChange={(e) => updateLocalProfile({ lmStudioUrl: e.target.value })}
                      data-testid="input-lmstudio-url"
                    />
                    <p className="text-xs text-muted-foreground">
                      In LM Studio: load a model, open the <strong>Developer / Local Server</strong> tab, click <strong>Start Server</strong>, then paste the URL here (default http://localhost:1234/v1). Fully offline — your keys never leave your machine.
                    </p>
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="lmstudio-model">Model identifier (detect loaded or enter custom)</Label>
                      <ModelCombobox
                        id="lmstudio-model"
                        provider="lmstudio"
                        placeholder="leave blank to use the loaded model"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-lmstudio-model"
                      />
                      <p className="text-xs text-muted-foreground">
                        Usually leave blank — LM Studio serves whichever model is loaded, or click Models to list loaded identifiers.
                      </p>
                    </div>
                    {hasChanges && (
                      <Button
                        onClick={saveProfile}
                        disabled={profileMutation.isPending}
                        size="sm"
                        className="mt-2"
                        data-testid="btn-save-lmstudio"
                      >
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* Generic OpenAI-compatible endpoint (llama.cpp, vLLM, text-generation-webui) */}
                {localProfile.preferredAiProvider === "custom_openai" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="custom-openai-url" className="flex items-center gap-2">
                      <Server className="h-4 w-4" />
                      OpenAI-compatible Endpoint URL
                    </Label>
                    <Input
                      id="custom-openai-url"
                      placeholder="http://localhost:8080/v1"
                      value={localProfile.customOpenaiUrl || ""}
                      onChange={(e) => updateLocalProfile({ customOpenaiUrl: e.target.value })}
                      data-testid="input-custom-openai-url"
                    />
                    <p className="text-xs text-muted-foreground">
                      Any server exposing <code>/chat/completions</code>: llama.cpp server (default :8080/v1), vLLM (:8000/v1), text-generation-webui (:5000/v1), LocalAI, or a remote OpenAI-compatible proxy.
                    </p>
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="custom-openai-key">API key (optional)</Label>
                      <Input
                        id="custom-openai-key"
                        type="password"
                        placeholder="most local servers ignore this"
                        value={localProfile.customOpenaiKey || ""}
                        onChange={(e) => updateLocalProfile({ customOpenaiKey: e.target.value })}
                        data-testid="input-custom-openai-key"
                      />
                    </div>
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="custom-openai-model">Model name (query /models or enter custom)</Label>
                      <ModelCombobox
                        id="custom-openai-model"
                        provider="custom_openai"
                        placeholder="e.g. llama-3.1-8b or whatever your server expects"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-custom-openai-model"
                      />
                    </div>
                    {hasChanges && (
                      <Button
                        onClick={saveProfile}
                        disabled={profileMutation.isPending}
                        size="sm"
                        className="mt-2"
                        data-testid="btn-save-custom-openai"
                      >
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* OpenRouter Configuration */}
                {localProfile.preferredAiProvider === "openrouter" && (
                  <div className="space-y-2 p-4 rounded-lg border bg-muted/30">
                    <Label htmlFor="openrouter-key" className="flex items-center gap-2">
                      <Key className="h-4 w-4" />
                      OpenRouter API Key
                    </Label>
                    <Input
                      id="openrouter-key"
                      type="password"
                      placeholder="sk-or-..."
                      value={localProfile.openRouterKey || ""}
                      onChange={(e) => updateLocalProfile({ openRouterKey: e.target.value })}
                      data-testid="input-openrouter-key"
                    />
                    <p className="text-xs text-muted-foreground">
                      Get your API key at{" "}
                      <a 
                        href="https://openrouter.ai/keys" 
                        target="_blank" 
                        rel="noopener noreferrer"
                        className="text-primary underline"
                      >
                        openrouter.ai/keys
                      </a>
                    </p>
                    <div className="space-y-2 mt-3">
                      <Label htmlFor="openrouter-model">Model (search 200+ live models or enter custom)</Label>
                      <ModelCombobox
                        id="openrouter-model"
                        provider="openrouter"
                        placeholder="anthropic/claude-3.5-sonnet"
                        value={localProfile.preferredModel || ""}
                        onChange={(preferredModel) => updateLocalProfile({ preferredModel })}
                        credentials={modelComboboxCredentials}
                        data-testid="input-openrouter-model"
                      />
                      <p className="text-xs text-muted-foreground">
                        Full catalog at{" "}
                        <a 
                          href="https://openrouter.ai/models" 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-primary underline"
                        >
                          openrouter.ai/models
                        </a>
                      </p>
                    </div>
                    {hasChanges && (
                      <Button 
                        onClick={saveProfile} 
                        disabled={profileMutation.isPending}
                        size="sm"
                        className="mt-2"
                        data-testid="btn-save-openrouter"
                      >
                        Save Settings
                      </Button>
                    )}
                  </div>
                )}

                {/* Test Connection — verify the selected provider is reachable + credentials work */}
                <div className="p-4 rounded-lg border bg-muted/30 space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <p className="font-medium">Test Connection</p>
                      <p className="text-xs text-muted-foreground">
                        Verify your selected compute provider is reachable and credentials work before you rely on it.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => testConnection.mutate()}
                      disabled={testConnection.isPending}
                      data-testid="btn-test-connection"
                    >
                      {testConnection.isPending ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <PlugZap className="h-4 w-4 mr-2" />
                      )}
                      {testConnection.isPending ? "Testing…" : "Test Connection"}
                    </Button>
                  </div>

                  {testResult && (
                    <div
                      className={`flex items-start gap-2 text-sm p-3 rounded-md ${
                        testResult.ok
                          ? "bg-green-500/10 text-green-700 dark:text-green-400"
                          : "bg-red-500/10 text-red-700 dark:text-red-400"
                      }`}
                      data-testid="test-connection-result"
                    >
                      {testResult.ok ? (
                        <Check className="h-4 w-4 mt-0.5 shrink-0" />
                      ) : (
                        <X className="h-4 w-4 mt-0.5 shrink-0" />
                      )}
                      <div className="space-y-1">
                        <p className="font-medium">
                          {testResult.ok
                            ? `Connected${testResult.provider ? ` — ${providerNames[testResult.provider] || testResult.provider}` : ""}`
                            : "Not connected"}
                          {testResult.ok && typeof testResult.latencyMs === "number" ? ` (${testResult.latencyMs}ms)` : ""}
                        </p>
                        {testResult.ok && testResult.detail && (
                          <p className="text-xs opacity-80">{testResult.detail}</p>
                        )}
                        {!testResult.ok && testResult.message && (
                          <p className="text-xs opacity-80">{testResult.message}</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
              )}
            </Card>
          </motion.div>

          {/* 3. Admin-only: Live Platform Credits Models & Profit-Margin Regulator */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.16 }}
            className="mb-6"
          >
            <AdminCreditsConfigCard />
          </motion.div>

          {/* Category Preferences Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
          >
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <CardTitle>Learning Categories</CardTitle>
                    <CardDescription>
                      Toggle categories on/off to customize your feed
                    </CardDescription>
                  </div>
                  <Badge variant="secondary" data-testid="badge-enabled-count">
                    {enabledCount} enabled
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {prefsLoading ? (
                  <>
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="flex items-center justify-between p-3 rounded-lg border border-border">
                        <div className="flex items-center gap-3">
                          <Skeleton className="h-10 w-10 rounded-md" />
                          <Skeleton className="h-5 w-32" />
                        </div>
                        <Skeleton className="h-6 w-10" />
                      </div>
                    ))}
                  </>
                ) : (
                  preferences?.map((pref, index) => {
                    const Icon = iconMap[pref.categoryIcon] || Brain;
                    const bgColor = colorMap[pref.categoryColor] || "bg-gray-500";

                    return (
                      <motion.div
                        key={pref.categoryId}
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: index * 0.05 }}
                        className={`flex items-center justify-between p-4 rounded-lg border transition-all ${
                          pref.enabled
                            ? "border-primary/30 bg-primary/5"
                            : "border-border bg-muted/30"
                        }`}
                        data-testid={`category-preference-${pref.categoryId}`}
                      >
                        <div className="flex items-center gap-3">
                          <div className={`p-2 rounded-md ${bgColor}`}>
                            <Icon className="h-5 w-5 text-white" />
                          </div>
                          <div>
                            <p className="font-medium">{pref.categoryName}</p>
                            <p className="text-sm text-muted-foreground">
                              {pref.enabled ? (
                                <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
                                  <Check className="h-3 w-3" /> Showing in feed
                                </span>
                              ) : (
                                <span className="flex items-center gap-1 text-muted-foreground">
                                  <X className="h-3 w-3" /> Hidden from feed
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                        <Switch
                          checked={pref.enabled}
                          onCheckedChange={(enabled) => {
                            toggleMutation.mutate({ categoryId: pref.categoryId, enabled });
                          }}
                          disabled={toggleMutation.isPending}
                          data-testid={`switch-category-${pref.categoryId}`}
                        />
                      </motion.div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Custom Feeds Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25 }}
            className="mt-6"
          >
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2">
                      <Rss className="h-5 w-5 text-primary" />
                      <CardTitle>Custom Feeds</CardTitle>
                    </div>
                    <CardDescription>
                      Create topic-filtered feeds for focused learning sessions
                    </CardDescription>
                  </div>
                  <Dialog open={showFeedDialog} onOpenChange={(open) => {
                    setShowFeedDialog(open);
                    if (!open) resetFeedForm();
                  }}>
                    <DialogTrigger asChild>
                      <Button size="sm" onClick={openCreateDialog} data-testid="btn-create-feed">
                        <Plus className="h-4 w-4 mr-1" />
                        New Feed
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
                      <DialogHeader>
                        <DialogTitle>{editingFeed ? "Edit Feed" : "Create Custom Feed"}</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 py-4">
                        <div className="space-y-2">
                          <Label htmlFor="feed-name">Feed Name</Label>
                          <Input
                            id="feed-name"
                            placeholder="e.g., Physics & Math, Open Source Focus"
                            value={feedName}
                            onChange={(e) => setFeedName(e.target.value)}
                            data-testid="input-feed-name"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Select Topics ({selectedTopicIds.length} selected)</Label>
                          <div className="max-h-60 overflow-y-auto border rounded-md p-3 space-y-2">
                            {allTopics?.map((topic) => (
                              <div
                                key={topic.id}
                                className="flex items-center gap-2"
                              >
                                <Checkbox
                                  id={`topic-${topic.id}`}
                                  checked={selectedTopicIds.includes(topic.id)}
                                  onCheckedChange={() => toggleTopicSelection(topic.id)}
                                  data-testid={`checkbox-topic-${topic.id}`}
                                />
                                <label
                                  htmlFor={`topic-${topic.id}`}
                                  className="text-sm cursor-pointer flex-1"
                                >
                                  {topic.title}
                                  <span className="text-xs text-muted-foreground ml-2 capitalize">
                                    ({topic.difficulty})
                                  </span>
                                </label>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                      <DialogFooter>
                        <DialogClose asChild>
                          <Button variant="outline" data-testid="btn-cancel-feed">Cancel</Button>
                        </DialogClose>
                        <Button
                          onClick={handleSaveFeed}
                          disabled={!feedName.trim() || selectedTopicIds.length === 0 || createFeedMutation.isPending || updateFeedMutation.isPending}
                          data-testid="btn-save-feed"
                        >
                          {createFeedMutation.isPending || updateFeedMutation.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin mr-1" />
                          ) : null}
                          {editingFeed ? "Update Feed" : "Create Feed"}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {feedsLoading ? (
                  <div className="space-y-3">
                    {[1, 2].map((i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : customFeeds && customFeeds.length > 0 ? (
                  <div className="space-y-3">
                    {/* All Topics option */}
                    <div
                      className={`flex items-center justify-between p-4 rounded-lg border transition-all ${
                        !customFeeds.some(f => f.isDefault)
                          ? "border-primary/30 bg-primary/5"
                          : "border-border bg-muted/30"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="p-2 rounded-md bg-muted">
                          <Rss className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="font-medium">All Topics</p>
                          <p className="text-sm text-muted-foreground">Default feed with all enabled categories</p>
                        </div>
                      </div>
                      <Button
                        variant={!customFeeds.some(f => f.isDefault) ? "default" : "outline"}
                        size="sm"
                        onClick={() => setDefaultFeedMutation.mutate(null)}
                        disabled={setDefaultFeedMutation.isPending}
                        data-testid="btn-set-default-all"
                      >
                        {!customFeeds.some(f => f.isDefault) ? (
                          <>
                            <Star className="h-3 w-3 mr-1 fill-current" />
                            Active
                          </>
                        ) : (
                          "Use"
                        )}
                      </Button>
                    </div>

                    {/* Custom feeds */}
                    {customFeeds.map((feed) => (
                      <div
                        key={feed.id}
                        className={`flex items-center justify-between p-4 rounded-lg border transition-all ${
                          feed.isDefault
                            ? "border-primary/30 bg-primary/5"
                            : "border-border bg-muted/30"
                        }`}
                        data-testid={`feed-item-${feed.id}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="p-2 rounded-md bg-muted shrink-0">
                            <Rss className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium truncate">{feed.name}</p>
                            <p className="text-sm text-muted-foreground">
                              {feed.topicIds.length} topic{feed.topicIds.length !== 1 ? "s" : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openEditDialog(feed)}
                            data-testid={`btn-edit-feed-${feed.id}`}
                          >
                            <Edit2 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => deleteFeedMutation.mutate(feed.id)}
                            disabled={deleteFeedMutation.isPending}
                            data-testid={`btn-delete-feed-${feed.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant={feed.isDefault ? "default" : "outline"}
                            size="sm"
                            onClick={() => setDefaultFeedMutation.mutate(feed.id)}
                            disabled={setDefaultFeedMutation.isPending}
                            data-testid={`btn-set-default-${feed.id}`}
                          >
                            {feed.isDefault ? (
                              <>
                                <Star className="h-3 w-3 mr-1 fill-current" />
                                Active
                              </>
                            ) : (
                              "Use"
                            )}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Rss className="h-8 w-8 mx-auto mb-3 opacity-50" />
                    <p>No custom feeds yet</p>
                    <p className="text-sm">Create a feed to focus on specific topics</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Keys & Support Section */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.28 }}
            className="mt-6"
          >
            <KeysAndSupportSection />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="mt-6"
          >
            <Card>
              <CardHeader>
                <CardTitle>About Your Feed</CardTitle>
                <CardDescription>
                  How category preferences work
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm text-muted-foreground">
                <p>
                  When you disable a category, cards from that category won&apos;t appear in your personalized feed.
                </p>
                <p>
                  You can still access all topics through the Knowledge Map, even if their category is disabled.
                </p>
                <p>
                  As we expand to more subjects and industries, you&apos;ll have finer control over what appears in your learning journey.
                </p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="mt-6"
          >
            <Card className="border-amber-500/30 bg-amber-500/5">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <RotateCcw className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                  <CardTitle>Reset to Defaults</CardTitle>
                </div>
                <CardDescription>
                  Having trouble seeing content? Reset your settings to enable all categories and enroll in all pathways.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  onClick={() => resetDefaultsMutation.mutate()}
                  disabled={resetDefaultsMutation.isPending}
                  variant="outline"
                  className="w-full border-amber-500/50 hover:bg-amber-500/10"
                  data-testid="btn-reset-defaults"
                >
                  {resetDefaultsMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Resetting...
                    </>
                  ) : (
                    <>
                      <RotateCcw className="mr-2 h-4 w-4" />
                      Reset All Settings to Default
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          </motion.div>
      </div>
    </AppLayout>
  );
}
