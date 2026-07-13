import { lazy, Suspense, useEffect } from "react";

const registryReloadEvent = "__tempo:reload-component-registry__";
let registryReloadVersion = 0;
const registryModulePath = "../.tempo/component-registry.ts";
const hostModulePath = "../.tempo/component-host";

const registryPreload = import(/* @vite-ignore */ registryModulePath);
const reloadRegistry = () =>
  import(/* @vite-ignore */ `${registryModulePath}?tempo-registry=${++registryReloadVersion}`);

const Host = lazy(async () => {
  const mod = await import(/* @vite-ignore */ hostModulePath);
  await registryPreload;
  return mod;
});

export default function TempoHost() {
  useEffect(() => {
    const handleRegistryReload = () => {
      void reloadRegistry();
    };

    window.addEventListener(registryReloadEvent, handleRegistryReload);
    return () => {
      window.removeEventListener(registryReloadEvent, handleRegistryReload);
    };
  }, []);

  return (
    <Suspense fallback={null}>
      <Host />
    </Suspense>
  );
}
