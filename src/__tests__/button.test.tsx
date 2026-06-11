import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, it, expect, vi } from "vitest"
import { Button } from "../components/ui/button"

describe("Button", () => {
  it("renders with children", () => {
    render(<Button>Click me</Button>)
    expect(
      screen.getByRole("button", { name: /click me/i })
    ).toBeVisible()
  })

  it("supports variants", () => {
    render(<Button variant="destructive">Delete</Button>)
    const btn = screen.getByRole("button", { name: /delete/i })
    expect(btn).toBeVisible()
    expect(btn.className).toContain("destructive")
  })

  it("supports sizes", () => {
    render(<Button size="lg">Large</Button>)
    const btn = screen.getByRole("button", { name: /large/i })
    expect(btn.className).toContain("h-10")
  })

  it("supports fullWidth", () => {
    render(<Button fullWidth>Full</Button>)
    const btn = screen.getByRole("button", { name: /full/i })
    expect(btn.className).toContain("w-full")
  })

  it("renders disabled state", () => {
    render(<Button disabled>Disabled</Button>)
    const btn = screen.getByRole("button", { name: /disabled/i })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute("aria-disabled", "true")
  })

  it("renders loading state with spinner", () => {
    render(<Button loading>Saving</Button>)
    const btn = screen.getByRole("button", { name: /saving/i })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute("aria-busy", "true")
    expect(btn.querySelector("svg")).toBeInTheDocument()
  })

  it("renders left icon", () => {
    render(
      <Button leftIcon={<span data-testid="left-icon">←</span>}>
        Back
      </Button>
    )
    expect(screen.getByTestId("left-icon")).toBeInTheDocument()
  })

  it("renders right icon", () => {
    render(
      <Button rightIcon={<span data-testid="right-icon">→</span>}>
        Next
      </Button>
    )
    expect(screen.getByTestId("right-icon")).toBeInTheDocument()
  })

  it("fires onClick", async () => {
    const handleClick = vi.fn()
    const user = userEvent.setup()
    render(<Button onClick={handleClick}>Click</Button>)
    await user.click(screen.getByRole("button", { name: /click/i }))
    expect(handleClick).toHaveBeenCalledTimes(1)
  })

  it("does not fire onClick when disabled", async () => {
    const handleClick = vi.fn()
    const user = userEvent.setup()
    render(
      <Button disabled onClick={handleClick}>
        Click
      </Button>
    )
    await user.click(screen.getByRole("button", { name: /click/i }))
    expect(handleClick).not.toHaveBeenCalled()
  })

  it("does not fire onClick when loading", async () => {
    const handleClick = vi.fn()
    const user = userEvent.setup()
    render(
      <Button loading onClick={handleClick}>
        Click
      </Button>
    )
    await user.click(screen.getByRole("button", { name: /click/i }))
    expect(handleClick).not.toHaveBeenCalled()
  })

  it("supports asChild", () => {
    render(
      <Button asChild>
        <a href="/test">Link Button</a>
      </Button>
    )
    expect(screen.getByRole("link", { name: /link button/i })).toBeVisible()
  })

  it("displays custom className", () => {
    render(<Button className="custom-class">Styled</Button>)
    const btn = screen.getByRole("button", { name: /styled/i })
    expect(btn.className).toContain("custom-class")
  })

  it("is keyboard accessible", async () => {
    const handleClick = vi.fn()
    render(<Button onClick={handleClick}>Key</Button>)
    const btn = screen.getByRole("button", { name: /key/i })
    btn.focus()
    await userEvent.keyboard("{Enter}")
    expect(handleClick).toHaveBeenCalled()
  })
})
