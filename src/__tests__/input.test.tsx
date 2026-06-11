import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, it, expect, vi } from "vitest"
import { Input } from "../components/ui/input"

describe("Input", () => {
  it("renders with placeholder", () => {
    render(<Input placeholder="Enter text" />)
    expect(screen.getByPlaceholderText("Enter text")).toBeVisible()
  })

  it("renders with label", () => {
    render(<Input label="Username" />)
    expect(screen.getByText("Username")).toBeVisible()
    expect(screen.getByLabelText("Username")).toBeVisible()
  })

  it("renders error message with role alert", () => {
    render(<Input label="Email" error="Invalid email" />)
    expect(screen.getByText("Invalid email")).toBeVisible()
    expect(screen.getByRole("alert")).toBeVisible()
    const input = screen.getByLabelText("Email")
    expect(input).toHaveAttribute("aria-invalid", "true")
  })

  it("renders description text", () => {
    render(<Input label="Name" description="Enter your full name" />)
    expect(screen.getByText("Enter your full name")).toBeVisible()
  })

  it("connects aria-describedby to description", () => {
    render(<Input label="Name" description="Your name" />)
    const input = screen.getByLabelText("Name")
    const describedby = input.getAttribute("aria-describedby")
    expect(describedby).toBeTruthy()
    const desc = document.getElementById(describedby!)
    expect(desc).toHaveTextContent("Your name")
  })

  it("connects aria-describedby to error", () => {
    render(<Input label="Name" error="Required" />)
    const input = screen.getByLabelText("Name")
    const describedby = input.getAttribute("aria-describedby")
    expect(describedby).toBeTruthy()
    const error = document.getElementById(describedby!)
    expect(error).toHaveTextContent("Required")
  })

  it("renders disabled state", () => {
    render(<Input disabled placeholder="Disabled" />)
    expect(screen.getByPlaceholderText("Disabled")).toBeDisabled()
  })

  it("renders required state", () => {
    render(<Input required aria-label="Required field" />)
    expect(screen.getByRole("textbox")).toBeRequired()
  })

  it("fires onChange", async () => {
    const handleChange = vi.fn()
    const user = userEvent.setup()
    render(<Input onChange={handleChange} placeholder="Type here" />)
    await user.type(screen.getByPlaceholderText("Type here"), "hello")
    expect(handleChange).toHaveBeenCalled()
  })

  it("accepts custom className", () => {
    render(<Input className="custom" placeholder="Styled" />)
    const input = screen.getByPlaceholderText("Styled")
    expect(input.className).toContain("custom")
  })

  it("generates unique id when not provided", () => {
    render(<Input label="Test Label" />)
    const input = screen.getByLabelText("Test Label")
    expect(input.id).toBeTruthy()
  })

  it("uses provided id", () => {
    render(<Input id="my-id" label="Label" />)
    expect(screen.getByLabelText("Label").id).toBe("my-id")
  })

  it("supports type attribute", () => {
    render(<Input type="email" placeholder="Email" />)
    const input = screen.getByPlaceholderText("Email")
    expect(input).toHaveAttribute("type", "email")
  })
})
