import { useEffect, useRef } from "react";

/**
 * Subscribes to window-level mouse events and forwards them through stable
 * callbacks, so React components never miss updates between re-renders.
 *
 * @param onMove Fired with the screen-space cursor coordinates on every move.
 * @param onDown Fired whenever a mouse button is pressed.
 * @param onUp Fired whenever a mouse button is released.
 */
export function useGlobalMouseHook(onMove: (x: number, y: number) => void, onDown: () => void, onUp: () => void) {
  const callbacks = useRef({ onMove, onDown, onUp });
  callbacks.current = { onMove, onDown, onUp };
  useEffect(() => {
    const move = (event: MouseEvent) => callbacks.current.onMove(event.screenX, event.screenY);
    const down = () => callbacks.current.onDown();
    const up = () => callbacks.current.onUp();
    window.addEventListener("mousemove", move, { passive: true });
    window.addEventListener("mousedown", down, { passive: true });
    window.addEventListener("mouseup", up, { passive: true });
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mousedown", down); window.removeEventListener("mouseup", up); };
  }, []);
}

/**
 * Subscribes to window-level key events for a single hotkey and reports its
 * held state through `onChange`. Re-subscribes whenever `hotkey` changes.
 *
 * @param hotkey The single key to listen for (case-insensitive).
 * @param onChange Called with `true` on keydown and `false` on keyup.
 */
export function useGlobalKeyboardHook(hotkey: string, onChange: (pressed: boolean) => void) {
  const callback = useRef(onChange);
  callback.current = onChange;
  useEffect(() => {
    const target = hotkey.toLowerCase();
    const down = (event: KeyboardEvent) => { if (event.key.toLowerCase() === target) callback.current(true); };
    const up = (event: KeyboardEvent) => { if (event.key.toLowerCase() === target) callback.current(false); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [hotkey]);
}
