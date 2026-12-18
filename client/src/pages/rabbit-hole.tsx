import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useRoute, useSearch, Link } from "wouter";
import { Helmet } from "react-helmet-async";
import { RabbitHole } from "@/components/rabbit-hole";
import { AppLayout } from "@/components/app-layout";
import { Loader2, ArrowLeft, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  courseUrl,
  unitUrl,
  parseCourseIdParam,
  parseUnitIdParam,
} from "@shared/urls";
import { getCourseReturnPath } from "@/lib/navigation-history";
import type { Topic, Category } from "@shared/schema";

export function RabbitHolePage() {
  const [location, navigate] = useLocation();
  const [matchUnit, unitParams] = useRoute("/course/:courseParam/unit/:unitParam");
  const [matchCourse, courseParams] = useRoute("/course/:courseParam");
  const searchString = useSearch();
  const searchParams = new URLSearchParams(searchString);

  const topicId =
    parseCourseIdParam(
      matchUnit ? unitParams?.courseParam : matchCourse ? courseParams?.courseParam : null,
    ) ?? parseCourseIdParam(searchParams.get("topic"));

  const activeUnitId =
    parseUnitIdParam(matchUnit ? unitParams?.unitParam : null) ??
    parseUnitIdParam(searchParams.get("unit"));

  const { data: topic, isLoading: topicLoading, error: topicError } = useQuery<Topic>({
    queryKey: ["/api/topics", topicId],
    enabled: topicId !== null,
  });

  const { data: category } = useQuery<Category>({
    queryKey: ["/api/categories", topic?.categoryId],
    enabled: !!topic?.categoryId,
  });

  // Normalize legacy `/rabbit-hole?topic=ID` and bare `/course/ID` URLs in-place to the
  // canonical human-readable `/course/ID-slug` (or `/course/ID-slug/unit/UNIT_ID`) URL
  // without adding a duplicate browser history entry.
  useEffect(() => {
    if (!topic) return;
    const canonical = activeUnitId
      ? unitUrl(topic.id, activeUnitId, topic.title)
      : courseUrl(topic.id, topic.title);
    const currentFull = `${location}${searchString ? `?${searchString}` : ""}`;
    if (currentFull !== canonical) {
      navigate(canonical, { replace: true });
    }
  }, [topic, activeUnitId, location, searchString, navigate]);

  const handleBack = () => {
    navigate(getCourseReturnPath());
  };

  if (topicId === null) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center min-h-[calc(100vh-8rem)] p-4">
          <Card className="max-w-md w-full">
            <CardContent className="pt-6 text-center space-y-4">
              <AlertCircle className="h-12 w-12 mx-auto text-destructive" />
              <div>
                <h2 className="text-xl font-semibold mb-2">No Course Selected</h2>
                <p className="text-muted-foreground">
                  Choose a course from your Command Center, Explore catalog, or 3D Knowledge Map.
                </p>
              </div>
              <div className="flex gap-2 justify-center">
                <Link href="/">
                  <Button variant="outline" data-testid="button-go-home">
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Command Center
                  </Button>
                </Link>
                <Link href="/explore">
                  <Button data-testid="button-go-to-explore">Explore Courses</Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </AppLayout>
    );
  }

  if (topicLoading) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center min-h-[calc(100vh-8rem)]">
          <div className="flex flex-col items-center gap-4">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-muted-foreground">Loading course...</p>
          </div>
        </div>
      </AppLayout>
    );
  }

  if (topicError || !topic) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center min-h-[calc(100vh-8rem)] p-4">
          <Card className="max-w-md w-full">
            <CardContent className="pt-6 text-center space-y-4">
              <AlertCircle className="h-12 w-12 mx-auto text-destructive" />
              <div>
                <h2 className="text-xl font-semibold mb-2">Course Not Found</h2>
                <p className="text-muted-foreground">
                  We couldn&apos;t find this course. It may have been removed or the link is invalid.
                </p>
              </div>
              <div className="flex gap-2 justify-center">
                <Link href="/">
                  <Button variant="outline" data-testid="button-back-home">
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Command Center
                  </Button>
                </Link>
                <Link href="/explore">
                  <Button data-testid="button-back-to-explore">Browse Catalog</Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout showMobileHeader={false}>
      <Helmet>
        <title>{topic.title} — SynapseJourney</title>
        <meta name="description" content={topic.description || `Learn ${topic.title} on SynapseJourney.`} />
      </Helmet>
      <RabbitHole
        topic={topic}
        category={category}
        onBack={handleBack}
        activeUnitId={activeUnitId}
        onSelectUnit={(unit) => navigate(unitUrl(topic.id, unit.id, topic.title))}
        onClearUnit={(opts) =>
          navigate(courseUrl(topic.id, topic.title), opts?.replace ? { replace: true } : undefined)
        }
      />
    </AppLayout>
  );
}

export default RabbitHolePage;
