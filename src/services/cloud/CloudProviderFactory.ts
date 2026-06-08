import type { CloudProvider, ProviderKind } from "@/services/cloud/CloudProvider";
import { GoogleDriveProvider } from "@/services/cloud/providers/GoogleDriveProvider";

const registry = new Map<ProviderKind, CloudProvider>();

export function registerProvider(provider: CloudProvider): void {
  registry.set(provider.kind, provider);
}

export function getProvider(kind: ProviderKind): CloudProvider | undefined {
  return registry.get(kind);
}

export function getProviders(): CloudProvider[] {
  return Array.from(registry.values());
}

// Auto-register built-in providers
registerProvider(new GoogleDriveProvider());
