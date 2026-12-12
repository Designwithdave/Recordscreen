import { useState } from "react";
import { CheckmarkCircle02Icon, PlusSignIcon, Settings01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Badge,
  IconButton,
  Kbd,
  OptionCard,
  ProgressBar,
  SectionLabel,
  StepList,
  StudioModal,
  StudioSlider,
  SwitchRow,
} from "@/components/ui/studio-foundations";

function ThemeGallery({ theme }: { theme: "dark" | "light" }) {
  const [layout, setLayout] = useState("cover");
  const [quality, setQuality] = useState("balanced");
  const [enabled, setEnabled] = useState(true);
  const [level, setLevel] = useState(50);
  const [modalOpen, setModalOpen] = useState(false);

  // TODO(design): replace gallery fixture values if this component is connected to live export state.
  return (
    <section className="sr-theme studio-gallery-panel" data-theme={theme} aria-label={`${theme} theme components`}>
      <div className="studio-gallery-panel__heading">
        <SectionLabel>{theme} theme</SectionLabel>
        <Badge tone="neutral">Component preview</Badge>
      </div>

      <div className="studio-gallery-grid">
        <section className="studio-foundation-card">
          <h2>Buttons</h2>
          <div className="studio-foundation-card__content">
            <Button variant="primary" size="md">Export</Button>
            <Button variant="secondary" size="md">Secondary</Button>
            <Button variant="ghost" size="md">Ghost</Button>
            <IconButton aria-label="Settings" variant="secondary" size="sm">
              <Settings01Icon aria-hidden="true" />
            </IconButton>
          </div>
        </section>

        <section className="studio-foundation-card">
          <h2>Segmented control</h2>
          <SegmentedControl
            ariaLabel={`${theme} preview layout`}
            value={layout}
            onChange={setLayout}
            options={[
              { label: "Cover", value: "cover" },
              { label: "Free", value: "free" },
            ]}
          />
        </section>

        <section className="studio-foundation-card">
          <h2>Option cards</h2>
          <div className="studio-gallery-options">
            <OptionCard
              name="Balanced"
              tag="CRF 22"
              description="A clear picture with a moderate file size."
              selected={quality === "balanced"}
              onClick={() => setQuality("balanced")}
            />
            <OptionCard
              name="Cloud"
              tag="Offline"
              description="Direct cloud upload is not connected."
              disabledReason="Not available in this build."
            />
          </div>
        </section>

        <section className="studio-foundation-card">
          <h2>Switch row</h2>
          <SwitchRow
            title="Click effect"
            description="Show a ring when the cursor clicks."
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        </section>

        <section className="studio-foundation-card">
          <h2>Slider</h2>
          <StudioSlider
            label="Zoom amount"
            min={0}
            max={100}
            step={1}
            value={level}
            defaultValue={50}
            formatValue={(value) => `${value}%`}
            onChange={setLevel}
            onReset={() => setLevel(50)}
          />
        </section>

        <section className="studio-foundation-card">
          <h2>Badges and keys</h2>
          <div className="studio-foundation-card__content">
            <Badge tone="ok">On timeline</Badge>
            <Badge tone="accent">Unsaved</Badge>
            <Badge>Ready</Badge>
            <Kbd>Space</Kbd>
            <Kbd>⌘ + Z</Kbd>
          </div>
        </section>

        <section className="studio-foundation-card">
          <h2>Steps and progress</h2>
          <StepList
            steps={[
              { id: "prepare", label: "Preparing frames", status: "done" },
              { id: "encode", label: "Encoding with FFmpeg", status: "active" },
              { id: "save", label: "Saving file", status: "pending" },
            ]}
          />
          <ProgressBar value={50} label="Gallery progress preview" className="mt-4" />
        </section>

        <section className="studio-foundation-card">
          <h2>Modal</h2>
          <div className="studio-foundation-card__content">
            <Button variant="secondary" onClick={() => setModalOpen(true)} leftIcon={<PlusSignIcon aria-hidden="true" />}>
              Open modal
            </Button>
            <span className="text-xs text-studio-text-2">Fixed header and footer, scrollable body.</span>
          </div>
          <StudioModal
            open={modalOpen}
            onOpenChange={setModalOpen}
            title="Export settings"
            description="The modal keeps its actions visible while the body scrolls."
            width={480}
            height={360}
            footer={<Button variant="primary" onClick={() => setModalOpen(false)}>Done</Button>}
          >
            <div className="studio-gallery-modal-copy">
              <CheckmarkCircle02Icon aria-hidden="true" />
              <p>Dialog focus, close, and theme styles are shared across the app.</p>
            </div>
          </StudioModal>
        </section>
      </div>
    </section>
  );
}

export default function DesignSystemPage() {
  return (
    <main className="studio-foundations studio-gallery">
      <header className="studio-foundations__header">
        <div>
          <h1 className="studio-foundations__title">ScreenRec UI gallery</h1>
          <p className="studio-foundations__subtitle">Shared controls rendered with the editor’s dark and light theme tokens.</p>
        </div>
      </header>
      <div className="studio-gallery-themes">
        <ThemeGallery theme="dark" />
        <ThemeGallery theme="light" />
      </div>
    </main>
  );
}
