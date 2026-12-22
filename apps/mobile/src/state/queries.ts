import type { ApplicationSummary, MissionControlResponse } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "react-native";
import { type MobileApiClient, MobileApiError } from "../lib/api";
import { mobileQueryKeys } from "../lib/query-keys";
import { useSession } from "./SessionProvider";

export function useApiClient(): () => MobileApiClient {
  const { client } = useSession();
  return useCallback(() => {
    if (!client) {
      throw new Error("Not connected");
    }
    return client;
  }, [client]);
}

function useApiQuery<T>(options: {
  queryKey: readonly unknown[];
  request: (client: MobileApiClient) => Promise<T>;
  enabled?: boolean;
}) {
  const { client, reportApiError } = useSession();
  const requireClient = useApiClient();
  const query = useQuery({
    queryKey: options.queryKey,
    queryFn: () => options.request(requireClient()),
    enabled: Boolean(client) && (options.enabled ?? true),
    retry: (failures, error) => !isNotFound(error) && failures < 1,
  });
  useEffect(() => {
    if (query.error) {
      reportApiError(query.error);
    }
  }, [query.error, reportApiError]);
  return query;
}

export function isNotFound(error: unknown): boolean {
  return error instanceof MobileApiError && error.status === 404;
}

export function useMissionControl() {
  return useApiQuery({
    queryKey: mobileQueryKeys.missionControl,
    request: (client) => client.getMissionControl(),
  });
}

/** Reads the cached logo version without fetching, so a list of avatars never causes requests. */
export function useLogoVersion(): string | undefined {
  const requireClient = useApiClient();
  return useQuery({
    queryKey: mobileQueryKeys.missionControl,
    queryFn: () => requireClient().getMissionControl(),
    select: (data: MissionControlResponse) => data.logoVersion,
    enabled: false,
  }).data;
}

export function useApplication(id: string) {
  return useApiQuery({
    queryKey: mobileQueryKeys.application(id),
    request: (client) => client.getApplication(id),
  });
}

export function useSettings() {
  return useApiQuery({
    queryKey: mobileQueryKeys.settings,
    request: (client) => client.getSettings(),
  });
}

export function useGmailFeed(enabled: boolean) {
  return useApiQuery({
    queryKey: mobileQueryKeys.gmail,
    request: (client) => client.getGmail(),
    enabled,
  });
}

/** Spins the pull-to-refresh control only for the user's own pull, not for live-update refetches. */
export function usePullToRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  }, [refetch]);
  return { refreshing, onRefresh };
}

export function useInvalidateApplication() {
  const queryClient = useQueryClient();
  return useCallback(
    (applicationId: string) => {
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.application(applicationId) });
    },
    [queryClient],
  );
}

export function usePreparePosting() {
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const invalidateApplication = useInvalidateApplication();
  return useMutation({
    mutationFn: (postingId: string) => requireClient().preparePosting(postingId),
    onSuccess: ({ applicationId }) => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      invalidateApplication(applicationId);
    },
    onError: (error) => {
      reportApiError(error);
      Alert.alert("Couldn't start Prepare", error.message);
    },
  });
}

export function useSubmitApplication() {
  const requireClient = useApiClient();
  const { reportApiError } = useSession();
  const invalidateApplication = useInvalidateApplication();
  const mutation = useMutation({
    mutationFn: (applicationId: string) => requireClient().submitApplication(applicationId),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    },
    onError: (error) => {
      reportApiError(error);
      Alert.alert("Couldn't submit", error.message);
    },
    onSettled: (_data, _error, applicationId) => invalidateApplication(applicationId),
  });

  const { mutate } = mutation;
  /** `canProceed` runs again on confirm, since answers can change while the alert is open. */
  const confirmAndSubmit = useCallback(
    (
      app: Pick<ApplicationSummary, "id" | "company" | "title">,
      canProceed: () => boolean = () => true,
    ) => {
      Alert.alert(
        `Submit to ${app.company}?`,
        `Nightswatch will submit your application for ${app.title} with your resume and saved answers. You can't undo this.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Submit",
            onPress: () => {
              if (canProceed()) {
                mutate(app.id);
              }
            },
          },
        ],
      );
    },
    [mutate],
  );

  return { confirmAndSubmit, isPending: mutation.isPending };
}
