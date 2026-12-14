import * as React from "react";
import { CheckmarkCircle02Icon, Cancel01Icon } from "hugeicons-react";
import { useTheme, type ThemePreference } from "@/state/theme";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { SegmentedControl } from "./segmented-control";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";

export type IconButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  "aria-label": string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, type = "button", variant = "ghost", size = "md", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn("studio-icon-button", className)}
      data-variant={variant}
      data-size={size}
      {...props}
    />
  ),
);
IconButton.displayName = "IconButton";

export interface OptionCardProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  name: string;
  tag?: string;
  description: string;
  selected?: boolean;
  disabledReason?: string;
  preview?: React.ReactNode;
}

export const OptionCard = React.forwardRef<HTMLButtonElement, OptionCardProps>(
  ({ name, tag, description, selected = false, disabledReason, preview, className, disabled, ...props }, ref) => {
    const isDisabled = disabled || Boolean(disabledReason);
    return (
      <button
        ref={ref}
        type="button"
        aria-pressed={selected}
        disabled={isDisabled}
        title={disabledReason}
        className={cn("studio-option-card", className)}
        {...props}
      >
        {preview && <span className="studio-option-card__preview">{preview}</span>}
        <span className="studio-option-card__top">
          <span className="studio-option-card__name">{name}</span>
          {tag && <span className="studio-option-card__tag">{tag}</span>}
        </span>
        <span className="studio-option-card__description">{description}</span>
        {disabledReason && <span className="studio-option-card__reason">{disabledReason}</span>}
      </button>
    );
  },
);
OptionCard.displayName = "OptionCard";

export interface SwitchRowProps {
  title: string;
  description: string;
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function SwitchRow({
  title,
  description,
  checked,
  onCheckedChange,
  disabled = false,
  className,
}: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked == null ? undefined : checked}
      data-neutral={checked == null ? "true" : undefined}
      disabled={disabled || checked == null || !onCheckedChange}
      className={cn("studio-switch-row", className)}
      onClick={() => checked != null && onCheckedChange?.(!checked)}
    >
      <span className="studio-switch-row__copy">
        <span className="studio-switch-row__title">{title}</span>
        <span className="studio-switch-row__description">{description}</span>
      </span>
      <span className="studio-switch-track" data-checked={checked == null ? "neutral" : checked} aria-hidden="true" />
    </button>
  );
}

export interface StudioSliderProps {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  defaultValue?: number;
  formatValue?: (value: number) => string;
  onReset?: () => void;
  className?: string;
  disabled?: boolean;
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  defaultValue,
  formatValue = (next) => String(next),
  onReset,
  className,
  disabled = false,
}: StudioSliderProps) {
  const id = React.useId();
  const range = max - min || 1;
  const percent = value == null ? 0 : Math.min(100, Math.max(0, ((value - min) / range) * 100));
  const defaultPercent = defaultValue == null ? null : Math.min(100, Math.max(0, ((defaultValue - min) / range) * 100));
  const isCustom = value != null && defaultValue != null && Math.abs(value - defaultValue) > 0.0001;

  return (
    <div className={cn("studio-slider", className)}>
      <div className="studio-slider__header">
        <label htmlFor={id} className="studio-slider__label">{label}</label>
        <output htmlFor={id} className="studio-slider__value" data-custom={isCustom} data-neutral={value == null ? "true" : undefined}>
          {value == null ? "—" : formatValue(value)}
        </output>
      </div>
      <div className="studio-slider__range-wrap">
        {defaultPercent !== null && (
        <span className="studio-slider__default-tick" style={{ left: `${defaultPercent}%` }} aria-hidden="true" />
        )}
        <span className="studio-slider__track" aria-hidden="true">
          <span
            className="studio-slider__fill"
            style={{ width: `${percent}%` }}
          />
        </span>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value ?? min}
          disabled={disabled || value == null}
          data-neutral={value == null ? "true" : undefined}
          className="sr-range studio-slider__range"
          style={{ "--range-fill": `${percent}%` } as React.CSSProperties}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
          aria-valuetext={value == null ? "Unavailable" : formatValue(value)}
        />
        <span
          className="studio-slider__knob"
          data-neutral={value == null ? "true" : undefined}
          style={{ left: `calc(${percent}% + ${9 - percent * 0.18}px)` }}
          aria-hidden="true"
        />
      </div>
      {onReset && defaultValue !== undefined && (
        <div className="studio-slider__footer">
          <Button type="button" variant="ghost" size="sm" disabled={!isCustom || disabled} onClick={onReset}>
            Reset
          </Button>
        </div>
      )}
    </div>
  );
}

export interface StudioModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  width?: number | string;
  height?: number | string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function StudioModal({
  open,
  onOpenChange,
  title,
  description,
  width = 760,
  height = 880,
  footer,
  children,
  className,
}: StudioModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        overlayClassName="studio-modal-overlay"
        className={cn("studio-modal-content", className)}
        style={{
          "--studio-modal-width": typeof width === "number" ? `${width}px` : width,
          "--studio-modal-height": typeof height === "number" ? `${height}px` : height,
        } as React.CSSProperties}
      >
        <DialogHeader className="studio-modal__header">
          <div>
            <DialogTitle className="studio-modal__title">{title}</DialogTitle>
            {description && <DialogDescription className="studio-modal__description">{description}</DialogDescription>}
          </div>
          <DialogClose asChild>
            <IconButton aria-label="Close dialog"><Cancel01Icon aria-hidden="true" /></IconButton>
          </DialogClose>
        </DialogHeader>
        <div className="studio-modal__body">{children}</div>
        {footer && <DialogFooter className="studio-modal__footer">{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

export interface StudioStep {
  id: string;
  label: string;
  status: "done" | "active" | "pending";
  detail?: string;
}

export function StepList({ steps, className }: { steps: StudioStep[]; className?: string }) {
  return (
    <ol className={cn("studio-step-list", className)}>
      {steps.map((step) => (
        <li key={step.id} className="studio-step-list__item" data-status={step.status}>
          <span className="studio-step-list__marker" aria-hidden="true">
            {step.status === "done" ? <CheckmarkCircle02Icon className="h-4 w-4" /> : null}
          </span>
          <span>{step.label}</span>
          {step.detail && <span className="studio-mono ml-auto text-xs text-studio-text-3">{step.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

export function ProgressBar({
  value,
  label,
  className,
}: {
  value: number;
  label: string;
  className?: string;
}) {
  const boundedValue = Math.min(100, Math.max(0, value));
  return (
    <div
      className={cn("studio-progress", className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={boundedValue}
    >
      <span className="studio-progress__fill" style={{ width: `${boundedValue}%` }} />
    </div>
  );
}

export type BadgeTone = "ok" | "accent" | "neutral";

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("studio-badge", className)} data-tone={tone}>
      {tone === "ok" && <span className="studio-badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function SectionLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h3 className={cn("studio-section-label", className)}>{children}</h3>;
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn("studio-kbd", className)}>{children}</kbd>;
}

export const Slider = StudioSlider;
export const Modal = StudioModal;

export function ThemePreferenceControl({ className }: { className?: string }) {
  const { themePreference, setThemePreference } = useTheme();
  const options: { label: string; value: ThemePreference }[] = [
    { label: "System", value: "system" },
    { label: "Light", value: "light" },
    { label: "Dark", value: "dark" },
  ];
  return (
    <SegmentedControl
      ariaLabel="Color theme"
      value={themePreference}
      onChange={setThemePreference}
      options={options}
      className={className}
    />
  );
}
