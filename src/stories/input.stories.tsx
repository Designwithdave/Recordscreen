import type { Meta, StoryObj } from "@storybook/react"
import { Input } from "@/components/ui/input"

const meta: Meta<typeof Input> = {
  title: "UI/Input",
  component: Input,
  argTypes: {
    disabled: { control: "boolean" },
    required: { control: "boolean" },
    type: { control: "select", options: ["text", "email", "password", "number", "search"] },
  },
  tags: ["autodocs"],
}
export default meta

type Story = StoryObj<typeof Input>

export const Default: Story = {
  args: { placeholder: "Type something..." },
}

export const WithLabel: Story = {
  args: { label: "Email", placeholder: "you@example.com", type: "email" },
}

export const WithDescription: Story = {
  args: {
    label: "Username",
    description: "This is your public display name.",
    placeholder: "johndoe",
  },
}

export const WithError: Story = {
  args: {
    label: "Email",
    error: "Please enter a valid email address.",
    placeholder: "invalid-email",
    type: "email",
  },
}

export const Disabled: Story = {
  args: { label: "Disabled", disabled: true, value: "Cannot edit" },
}

export const Required: Story = {
  args: { label: "Required Field", required: true, placeholder: "Must fill" },
}

export const FileInput: Story = {
  args: { label: "Upload", type: "file" },
}

export const Password: Story = {
  args: { label: "Password", type: "password", placeholder: "Enter password" },
}
