import { lazy, Suspense, useEffect } from "react";

const registryReloadEvent = "__tempo:reload-component-registry__";
let registryReloadVersion = 0;

const registryPreload = import("../.tempo/component-registry.ts");
const reloadRegistry = () =>
  import(`../.tempo/component-registry.ts?tempo-registry=${++registryReloadVersion}`);

const Host = lazy(async () => {
  const mod = await import("../.tempo/component-host");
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
