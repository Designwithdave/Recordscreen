import type { Meta, StoryObj } from "@storybook/react"
import { Button } from "@/components/ui/button"
import { ArrowRight01Icon } from "hugeicons-react"

const meta: Meta<typeof Button> = {
  title: "UI/Button",
  component: Button,
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "destructive", "outline", "secondary", "ghost", "link"],
    },
    size: {
      control: "select",
      options: ["default", "sm", "lg", "icon"],
    },
    fullWidth: { control: "boolean" },
    loading: { control: "boolean" },
    disabled: { control: "boolean" },
    asChild: { control: "boolean" },
  },
  tags: ["autodocs"],
}
export default meta

type Story = StoryObj<typeof Button>

export const Default: Story = {
  args: { children: "Button" },
}

export const Secondary: Story = {
  args: { children: "Secondary", variant: "secondary" },
}

export const Destructive: Story = {
  args: { children: "Destructive", variant: "destructive" },
}

export const Outline: Story = {
  args: { children: "Outline", variant: "outline" },
}

export const Ghost: Story = {
  args: { children: "Ghost", variant: "ghost" },
}

export const Link: Story = {
  args: { children: "Link", variant: "link" },
}

export const Small: Story = {
  args: { children: "Small", size: "sm" },
}

export const Large: Story = {
  args: { children: "Large", size: "lg" },
}

export const Icon: Story = {
  args: { children: <ArrowRight01Icon className="h-4 w-4" />, size: "icon", "aria-label": "Next" },
}

export const FullWidth: Story = {
  args: { children: "Full Width Button", fullWidth: true },
}

export const Loading: Story = {
  args: { children: "Saving...", loading: true },
}

export const Disabled: Story = {
  args: { children: "Disabled", disabled: true },
}

export const WithLeftIcon: Story = {
  args: {
    children: "Back",
    leftIcon: <ArrowRight01Icon className="h-4 w-4 rotate-180" />,
  },
}

export const WithRightIcon: Story = {
  args: {
    children: "Next",
    rightIcon: <ArrowRight01Icon className="h-4 w-4" />,
  },
}

export const AsChild: Story = {
  args: {
    asChild: true,
    children: <a href="/">Link styled as button</a>,
  },
  render: (args) => (
    <Button asChild>
      <a href="/">{args.children}</a>
    </Button>
  ),
}
