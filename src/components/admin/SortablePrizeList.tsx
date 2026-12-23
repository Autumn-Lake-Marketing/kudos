"use client";

/**
 * Admin > Prizes: drag a row by its handle to change the order (the shop, /kudos-prizes and the
 * Slack redeem dropdown follow it). Mouse, touch (the handle doesn't scroll the page) and keyboard
 * (Tab to a handle, Space to pick it up, arrow keys to move, Space to drop, Escape to cancel)
 * all work, with screen reader announcements. Only the handle starts a drag, so the row's links
 * and buttons click as before.
 *
 * The new order shows at once and is saved on drop with the whole list (reorderPrizesAction());
 * "Saved" confirms it, and a refusal puts the list back as it was with the reason. Only the order
 * is kept here: each row's content (status, buttons) always comes from the latest server render,
 * so Publish / Archive show their result without a reload.
 */
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/app/admin/actions";

export interface SortablePrize {
  id: string;
  name: string;
  /** The row's own cells (photo, name, status, buttons), rendered on the server. */
  content: React.ReactNode;
}

export const ORDER_SAVED_TEXT = "Saved";
export const ORDER_HELP_TEXT =
  "Drag a prize by its handle to change the order in the shop and in Slack. With a keyboard: Tab to a handle, press Space, use the arrow keys, then Space again.";

type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

function Row({ prize, disabled }: { prize: SortablePrize; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: prize.id, disabled });
  return (
    <li
      ref={setNodeRef}
      className={`admin-prize-row sortable${isDragging ? " dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-prize-id={prize.id}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="drag-handle"
        aria-label={`Move ${prize.name}`}
        title="Drag to reorder"
        {...attributes}
        {...listeners}
      >
        <svg aria-hidden="true" viewBox="0 0 12 20" width="12" height="20" focusable="false">
          {[3, 9].flatMap((x) => [3, 10, 17].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
        </svg>
      </button>
      {prize.content}
    </li>
  );
}

export function SortablePrizeList({ prizes, save }: { prizes: SortablePrize[]; save: (ids: string[]) => Promise<ActionResult> }) {
  const serverOrder = prizes.map((p) => p.id);
  const [order, setOrder] = useState(serverOrder);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();
  const hideSaved = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A new order or set of prizes from the server (after a save, a new prize, an archive) replaces
  // ours, except while our own save is on its way (its answer brings the order back).
  const serverKey = serverOrder.join(",");
  const [shownKey, setShownKey] = useState(serverKey);
  if (serverKey !== shownKey && status.kind !== "saving") {
    setShownKey(serverKey);
    setOrder(serverOrder);
  }
  const byId = new Map(prizes.map((p) => [p.id, p]));
  const items = order.flatMap((id) => byId.get(id) ?? []);
  useEffect(() => () => void (hideSaved.current && clearTimeout(hideSaved.current)), []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    // A short press on the handle starts it on touch screens, so a swipe elsewhere still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const nameOf = (id: unknown) => items.find((p) => p.id === id)?.name ?? "The prize";
  const position = (id: unknown) => items.findIndex((p) => p.id === id) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}. Position ${position(active.id)} of ${items.length}.`,
    onDragOver: ({ active, over }) => (over ? `${nameOf(active.id)} is at position ${position(over.id)} of ${items.length}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `${nameOf(active.id)} dropped at position ${position(over.id)} of ${items.length}.` : `${nameOf(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Cancelled. ${nameOf(active.id)} is back at position ${position(active.id)}.`,
  };

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const before = items.map((p) => p.id);
    const next = arrayMove(before, before.indexOf(String(active.id)), before.indexOf(String(over.id)));
    setOrder(next);
    setStatus({ kind: "saving" });
    if (hideSaved.current) clearTimeout(hideSaved.current);
    startTransition(async () => {
      let result: ActionResult;
      try {
        result = await save(next);
      } catch {
        result = { ok: false, message: "Couldn't save the new order. Try again." };
      }
      if (result?.ok) {
        setStatus({ kind: "saved" });
        hideSaved.current = setTimeout(() => setStatus({ kind: "idle" }), 3000);
      } else {
        setOrder(before);
        setStatus({ kind: "error", message: `${result?.message ?? "Couldn't save the new order."} The list is back as it was.` });
      }
    });
  }

  const saving = status.kind === "saving";
  return (
    <div className="sortable-prizes">
      <p className="muted small" id="prize-order-help">
        {ORDER_HELP_TEXT}
      </p>
      <p className={status.kind === "error" ? "result error order-status" : "order-status"} role="status" aria-live="polite">
        {status.kind === "saving" ? "Saving…" : status.kind === "saved" ? ORDER_SAVED_TEXT : status.kind === "error" ? status.message : ""}
      </p>
      <DndContext
        id="admin-prize-order"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: ORDER_HELP_TEXT } }}
      >
        <SortableContext items={items.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <ul className="admin-prize-list" aria-describedby="prize-order-help">
            {items.map((p) => (
              <Row key={p.id} prize={p} disabled={saving} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </div>
  );
}
