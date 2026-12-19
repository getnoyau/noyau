// SPDX-License-Identifier: AGPL-3.0-only
// Cards slide from their old place to the new one when the order of a column changes.
import React from "react";

const SLIDE_MS = 200;
const FLIP_ID = "flip";
export const prefersReducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const measure = (root) => new Map([...root.querySelectorAll("[data-flip]")].map((node) => [node.dataset.flip, node.getBoundingClientRect()]));
const isOnScreen = (rect) => rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;

// A class because only getSnapshotBeforeUpdate reads the layout just before React moves the cards.
export class BoardFlip extends React.Component {
  root = React.createRef();

  getSnapshotBeforeUpdate(previous) {
    if (previous.signature === this.props.signature || prefersReducedMotion()) return null;
    return measure(this.root.current);
  }

  componentDidUpdate(_props, _state, before) {
    if (!before) return;
    const nodes = [...this.root.current.querySelectorAll("[data-flip]")];
    for (const node of nodes) for (const animation of node.getAnimations()) if (animation.id === FLIP_ID) animation.cancel();
    // Read everything, then animate: one layout for the whole board.
    const after = nodes.map((node) => node.getBoundingClientRect());
    nodes.forEach((node, index) => {
      const from = before.get(node.dataset.flip), to = after[index];
      if (!from?.width || !to.width || (!isOnScreen(from) && !isOnScreen(to))) return;
      const x = from.left - to.left, y = from.top - to.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
      const easing = getComputedStyle(node).getPropertyValue("--ny-ease").trim() || "ease-out";
      node.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { id: FLIP_ID, duration: SLIDE_MS, easing });
      if (Math.abs(x) >= 1) this.raiseColumn(node);
    });
  }

  // Columns are stacking contexts: a card that crosses one must pass over it.
  raiseColumn(node) {
    const column = node.closest(".todo-board-column");
    if (!column) return;
    column.setAttribute("data-receiving", "");
    setTimeout(() => column.removeAttribute("data-receiving"), SLIDE_MS);
  }

  render() {
    const { signature: _signature, children, ...rest } = this.props;
    return <div ref={this.root} {...rest}>{children}</div>;
  }
}
