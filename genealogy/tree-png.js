"use strict";

// Use the displayed pedigree, including repeated ancestors and evidence flags.
// Measure a separate, unzoomed copy so that neither Fit nor scrolling crops it.
async function saveTreePng(scale, filename) {
  const tree = scale.firstElementChild.cloneNode(true);
  if (scale.closest(".vertical")) tree.classList.add("vertical");
  tree.classList.add("png-tree");
  tree.setAttribute("aria-hidden", "true");
  tree.querySelectorAll(".more-node").forEach((button) => button.remove());
  const canvas = document.createElement("canvas");
  document.body.append(tree);
  try {
    drawPedigree(tree, canvas);
  } finally {
    tree.remove();
  }

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("PNG encoding failed");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function drawPedigree(tree, canvas) {
  const bounds = tree.getBoundingClientRect();
  const margin = 24;
  const w = bounds.width + margin * 2;
  const h = bounds.height + margin * 2;
  // Keep the entire tree within mobile canvas limits, even at ten generations.
  const ratio = Math.min(2, 16000 / Math.max(w, h), Math.sqrt(16e6 / (w * h)));
  canvas.width = Math.floor(w * ratio);
  canvas.height = Math.floor(h * ratio);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fcfaf5";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(ratio, ratio);
  ctx.translate(margin - bounds.x, margin - bounds.y);
  ctx.textBaseline = "middle";

  function line(x, y, endX, endY, tentative = false) {
    ctx.strokeStyle = tentative ? "#a45a35" : "#939e8e";
    ctx.lineWidth = 1.25;
    ctx.setLineDash(tentative ? [4, 3] : []);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
  }

  // Draw in generation and sibling coordinates, swapping axes for vertical trees.
  const vertical = tree.classList.contains("vertical");
  function anchor(node, outgoing) {
    const box = node.querySelector(".tree-card").getBoundingClientRect();
    return vertical
      ? [outgoing ? box.bottom : box.top, box.left + box.width / 2]
      : [outgoing ? box.right : box.left, box.top + box.height / 2];
  }
  function segment(x, y, u, v, tentative) {
    if (vertical) line(y, x, v, u, tentative);
    else line(x, y, u, v, tentative);
  }
  for (const group of tree.querySelectorAll(".offspring")) {
    const [start, center] = anchor(group.previousElementSibling, true);
    const mid = (start + anchor(group.firstElementChild, false)[0]) / 2;
    segment(start, center, mid, center);
    let low = center, high = center;
    for (const branch of group.children) {
      const [end, row] = anchor(branch, false);
      low = Math.min(low, row);
      high = Math.max(high, row);
      segment(mid, row, end, row, branch.classList.contains("tentative"));
    }
    segment(mid, low, mid, high);
  }

  ctx.setLineDash([]);
  for (const card of tree.querySelectorAll(".tree-card")) {
    const { x, y, width, height } = card.getBoundingClientRect();
    const css = getComputedStyle(card);
    ctx.fillStyle = css.backgroundColor;
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = css.borderTopColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, width, height);
    ctx.fillStyle = css.borderLeftColor;
    ctx.fillRect(x, y, 4, height);
    for (const label of card.children) drawLabel(label);
  }

  // Use the browser's actual line breaks without rasterizing HTML or fetching
  // third-party fonts. Each label contains just one text node.
  function drawLabel(label) {
    const text = label.firstChild;
    if (!text) return;
    const css = getComputedStyle(label);
    ctx.font = css.fontWeight + " " + css.fontSize + " " + css.fontFamily;
    ctx.fillStyle = css.color;
    const range = document.createRange();
    let start = 0,
      row;
    function finish(end) {
      if (row)
        ctx.fillText(
          text.data.slice(start, end).trimEnd(),
          row.x,
          row.y + row.height / 2,
        );
    }
    for (let i = 0; i < text.length; ) {
      const next = i + (text.data.codePointAt(i) > 65535 ? 2 : 1);
      range.setStart(text, i);
      range.setEnd(text, next);
      const box = range.getBoundingClientRect();
      if (!row || box.y !== row.y) {
        finish(i);
        start = i;
        row = box;
      }
      i = next;
    }
    finish(text.length);
  }
}
