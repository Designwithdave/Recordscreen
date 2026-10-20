import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VolumeHighIcon, MagicWand01Icon, Loading01Icon } from "../editorIcons";
import SidebarSection from "../SidebarSection";
import type { AudioTabProps } from "./types";

export default function AudioTab({
  sections,
  cleanupAmount,
  onCleanupAmountChange,
  onReduceNoise,
  isReducingNoise,
  isPlaying,
  noiseResult,
}: AudioTabProps) {
  const { shouldShowSection, isSectionExpanded, toggleSection } = sections;

  return (
    <>
      {shouldShowSection("enhancement", ["audio", "enhancement", "cleanup", "cleanup amount"]) && (
      <SidebarSection
        sectionId="audio-enhancement"
        expanded={isSectionExpanded("audio-enhancement")}
        onToggle={toggleSection}
        icon={<VolumeHighIcon className="h-4 w-4 text-emerald-400" />}
        title="Enhancement"
        description="Tune cleanup strength before applying"
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-black/58 dark:text-foreground/65")}>Cleanup</span>
            <span className={cn("font-mono", "text-black/38 dark:text-foreground/48")}>{cleanupAmount}%</span>
          </div>
          <Slider
            value={[cleanupAmount]}
            onValueChange={onCleanupAmountChange}
            min={0}
            max={100}
            step={5}
            fillVariant="warm"
            tickCount={6}
          />
        </div>
      </SidebarSection>
      )}
      {shouldShowSection("noise", ["noise removal", "background noise", "reduce background noise", "apply cleanup", "reapply cleanup", "applying cleanup"]) && (
      <SidebarSection
        sectionId="audio-noise"
        expanded={isSectionExpanded("audio-noise")}
        onToggle={toggleSection}
        icon={<MagicWand01Icon className="h-4 w-4 text-cyan-400" />}
        title="Noise Removal"
        description="Reduce background noise without extra routing"
      >
        <div className={cn("rounded-xl bg-secondary p-3 text-[11px]", "text-black/58 dark:text-foreground/65")}>
          Reduce background noise without exposing separate technical controls.
        </div>
        <Button
          variant="ghost"
          onClick={onReduceNoise}
          disabled={isReducingNoise || isPlaying}
          className="button-primary h-9 rounded-xl"
        >
          {isReducingNoise ? (
            <><Loading01Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Applying Cleanup</>
          ) : noiseResult ? (
            <><VolumeHighIcon className="mr-1.5 h-3.5 w-3.5" /> Reapply Cleanup</>
          ) : (
            <><VolumeHighIcon className="mr-1.5 h-3.5 w-3.5" /> Apply Cleanup</>
          )}
        </Button>
      </SidebarSection>
      )}
    </>
  );
}
