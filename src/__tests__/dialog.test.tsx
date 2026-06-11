import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, it, expect } from "vitest"
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "../components/ui/dialog"

describe("Dialog", () => {
  it("renders trigger button", () => {
    render(
      <Dialog>
        <DialogTrigger>Open dialog</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Test Title</DialogTitle>
            <DialogDescription>Test description</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    )
    expect(
      screen.getByRole("button", { name: /open dialog/i })
    ).toBeVisible()
  })

  it("opens and shows content", async () => {
    const user = userEvent.setup()
    render(
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dialog Title</DialogTitle>
            <DialogDescription>Dialog Description</DialogDescription>
          </DialogHeader>
          <p>Body content</p>
        </DialogContent>
      </Dialog>
    )

    await user.click(screen.getByRole("button", { name: /open/i }))
    expect(screen.getByText("Dialog Title")).toBeVisible()
    expect(screen.getByText("Dialog Description")).toBeVisible()
    expect(screen.getByText("Body content")).toBeVisible()
  })

  it("closes on close button click", async () => {
    const user = userEvent.setup()
    render(
      <Dialog defaultOpen>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogTitle>Title</DialogTitle>
        </DialogContent>
      </Dialog>
    )

    expect(screen.getByText("Title")).toBeVisible()
    const closeBtn = screen.getByRole("button", { name: /close/i })
    await user.click(closeBtn)
    await screen.findByText("Open")
  })

  it("supports showClose prop to hide close button", () => {
    render(
      <Dialog defaultOpen>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent showClose={false}>
          <DialogTitle>No Close</DialogTitle>
        </DialogContent>
      </Dialog>
    )

    expect(screen.queryByRole("button", { name: /close/i })).toBeNull()
  })

  it("has correct ARIA roles", () => {
    render(
      <Dialog defaultOpen>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogTitle>ARIA Test</DialogTitle>
          <DialogDescription>Description</DialogDescription>
        </DialogContent>
      </Dialog>
    )

    expect(screen.getByRole("dialog")).toBeVisible()
    expect(screen.getByText("ARIA Test")).toBeVisible()
  })
})
