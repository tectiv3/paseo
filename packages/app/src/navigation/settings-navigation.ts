import { router, type Href } from "expo-router";
import { navigateToLastWorkspace } from "@/stores/navigation-active-workspace-store";
import {
  buildClientHostSettingsRoute,
  buildOpenProjectRoute,
  buildProjectSettingsRoute,
  buildProjectsSettingsRoute,
  buildProviderSettingsRoute,
  buildSettingsHostSectionRoute,
  buildSettingsRoute,
  buildSettingsSectionRoute,
  type HostSectionSlug,
  type SettingsSectionSlug,
} from "@/utils/host-routes";

export type SettingsView =
  | { kind: "plugin"; serverId: string; pluginId: string; screenId?: string }
  | { kind: "pluginListing"; serverId: string; listingId: string }
  | { kind: "root" }
  | { kind: "section"; section: SettingsSectionSlug }
  | { kind: "clientHost"; serverId: string }
  | { kind: "host"; serverId: string; section: HostSectionSlug }
  | { kind: "project"; serverId: string; projectId: string }
  | { kind: "provider"; serverId: string; providerId: string };

export function openHostOverview(serverId: string): void {
  router.push(buildSettingsHostSectionRoute(serverId, "daemon"));
}

export function openClientHostSettings(serverId: string): void {
  router.push(buildClientHostSettingsRoute(serverId));
}

export function openProjectSettings(serverId: string, projectId: string): void {
  router.push(buildProjectSettingsRoute(serverId, projectId));
}

export function openProviderSettings(serverId: string, providerId: string): void {
  router.push(buildProviderSettingsRoute(serverId, providerId));
}

export function returnFromSettings(view: SettingsView): void {
  if (view.kind === "root") {
    if (!navigateToLastWorkspace()) {
      // Detail pages such as a plugin's page are pushed onto Settings; replacing only the top
      // entry would leave the rest of Settings mounted underneath.
      if (router.canDismiss()) router.dismissAll();
      router.replace(buildOpenProjectRoute());
    }
    return;
  }

  let parent: Href = buildSettingsRoute();
  if (view.kind === "clientHost") parent = buildSettingsSectionRoute("hosts");
  if (view.kind === "plugin" || view.kind === "pluginListing")
    parent = buildSettingsHostSectionRoute(view.serverId, "plugins");
  if (view.kind === "project") parent = buildProjectsSettingsRoute(view.serverId);
  if (view.kind === "provider") parent = buildSettingsHostSectionRoute(view.serverId, "providers");
  router.dismissTo(parent as Href);
}
