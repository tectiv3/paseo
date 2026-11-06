import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { SettingsInfoTip } from "@/components/settings/headings/settings-info-tip";
import { useFetchQuery } from "@/data/query";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { settingsStyles } from "@/styles/settings";

// Read-only. The policy lives in a file no sandboxed process can write, so this card never
// edits it: the CLI (`paseo daemon sandbox edit`) is the only writer.
export function SandboxStatusCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const isSupported = useHostFeature(serverId, "sandboxStatus");
  const query = useFetchQuery({
    queryKey: ["daemon-sandbox-status", serverId],
    dataShape: "value",
    staleTimeMs: 30_000,
    enabled: Boolean(client && isConnected && isSupported),
    queryFn: async () => {
      if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
      return (await client.getDaemonStatus()).sandbox ?? null;
    },
  });
  const sandbox = query.data;
  if (!isConnected || !isSupported || !sandbox) return null;

  const sandboxed = sandbox.mode === "seatbelt";
  return (
    <View style={settingsStyles.card} testID="host-page-sandbox-status-card">
      <View style={settingsStyles.row}>
        <View style={settingsStyles.rowContent}>
          <View style={styles.titleRow}>
            <Text style={settingsStyles.rowTitle}>{t("settings.host.agents.sandbox.title")}</Text>
            <SettingsInfoTip
              title={t("settings.host.agents.sandbox.title")}
              info={t("settings.host.agents.sandbox.info")}
            />
          </View>
          <Text style={settingsStyles.rowHint} testID="host-page-sandbox-status-value">
            {sandboxed
              ? t("settings.host.agents.sandbox.on", { hash: sandbox.hash ?? "?" })
              : t("settings.host.agents.sandbox.off")}
          </Text>
          {sandbox.restartRequired ? (
            <Text style={settingsStyles.rowError} testID="host-page-sandbox-restart-required">
              {t("settings.host.agents.sandbox.restartRequired")}
            </Text>
          ) : null}
          {sandbox.configError ? (
            <Text style={settingsStyles.rowError}>
              {t("settings.host.agents.sandbox.configError", { error: sandbox.configError })}
            </Text>
          ) : null}
        </View>
      </View>
      {sandbox.config?.enabled
        ? (
            [
              ["write", sandbox.config.write],
              ["read", sandbox.config.read],
              ["deny", sandbox.config.deny],
            ] as const
          ).map(([kind, paths]) => (
            <View style={settingsStyles.row} key={kind}>
              <View style={settingsStyles.rowContent}>
                <Text style={settingsStyles.rowTitle}>
                  {t(`settings.host.agents.sandbox.${kind}`)}
                </Text>
                <Text style={settingsStyles.rowHint} selectable>
                  {paths.length > 0 ? paths.join("\n") : t("settings.host.agents.sandbox.none")}
                </Text>
              </View>
            </View>
          ))
        : null}
      <View style={settingsStyles.row}>
        <View style={settingsStyles.rowContent}>
          <Text style={settingsStyles.rowHint} selectable>
            {t("settings.host.agents.sandbox.editHint", { file: sandbox.configFile })}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
