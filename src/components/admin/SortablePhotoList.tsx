"use client";

/**
 * A prize's photos on Admin > Prizes > a prize: drag a row by its handle to change the gallery
 * order (the first photo is the cover in Rewards). Same pattern as SortablePrizeList: mouse,
 * touch and keyboard (Tab to a handle, Space, arrow keys, Space), saved on drop with the whole
 * order (reorderPrizeImagesAction()); a refusal puts the list back with the reason. Each row also
 * has Move up / Move down / Make cover buttons (plain forms, rendered on the server), so the
 * order can be changed without dragging or without JavaScript.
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

export interface SortablePhoto {
  id: string;
  /** Read out while dragging ("Photo 2"). */
  label: string;
  /** The row's own cells (thumbnail, description, buttons), rendered on the server. */
  content: React.ReactNode;
}

export const PHOTO_ORDER_HELP_TEXT =
  "Drag a photo by its handle to change the order; the first one is the cover. With a keyboard: Tab to a handle, press Space, use the arrow keys, then Space again.";

type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

function Row({ photo, disabled }: { photo: SortablePhoto; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: photo.id, disabled });
  return (
    <li ref={setNodeRef} className={`photo-row sortable${isDragging ? " dragging" : ""}`} style={{ transform: CSS.Translate.toString(transform), transition }} data-image-id={photo.id}>
      <button type="button" ref={setActivatorNodeRef} className="drag-handle" aria-label={`Move ${photo.label}`} title="Drag to reorder" {...attributes} {...listeners}>
        <svg aria-hidden="true" viewBox="0 0 12 20" width="12" height="20" focusable="false">
          {[3, 9].flatMap((x) => [3, 10, 17].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
        </svg>
      </button>
      {photo.content}
    </li>
  );
}

export function SortablePhotoList({ photos, save }: { photos: SortablePhoto[]; save: (ids: string[]) => Promise<ActionResult> }) {
  const serverOrder = photos.map((p) => p.id);
  const [order, setOrder] = useState(serverOrder);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [, startTransition] = useTransition();
  const hideSaved = useRef<ReturnType<typeof setTimeout> | null>(null);

  const serverKey = serverOrder.join(",");
  const [shownKey, setShownKey] = useState(serverKey);
  if (serverKey !== shownKey && status.kind !== "saving") {
    setShownKey(serverKey);
    setOrder(serverOrder);
  }
  const byId = new Map(photos.map((p) => [p.id, p]));
  const items = order.flatMap((id) => byId.get(id) ?? []);
  useEffect(() => () => void (hideSaved.current && clearTimeout(hideSaved.current)), []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const nameOf = (id: unknown) => items.find((p) => p.id === id)?.label ?? "The photo";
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
        result = { ok: false, message: "Couldn't save the photo order. Try again." };
      }
      if (result?.ok) {
        setStatus({ kind: "saved" });
        hideSaved.current = setTimeout(() => setStatus({ kind: "idle" }), 3000);
      } else {
        setOrder(before);
        setStatus({ kind: "error", message: `${result?.message ?? "Couldn't save the photo order."} The photos are back as they were.` });
      }
    });
  }

  const saving = status.kind === "saving";
  return (
    <div className="sortable-photos">
      <p className="muted small" id="photo-order-help">
        {PHOTO_ORDER_HELP_TEXT}
      </p>
      <p className={status.kind === "error" ? "result error order-status" : "order-status"} role="status" aria-live="polite">
        {status.kind === "saving" ? "Saving…" : status.kind === "saved" ? "Saved" : status.kind === "error" ? status.message : ""}
      </p>
      <DndContext
        id="admin-photo-order"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: PHOTO_ORDER_HELP_TEXT } }}
      >
        <SortableContext items={items.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          <ul className="photo-list" aria-describedby="photo-order-help">
            {items.map((p) => (
              <Row key={p.id} photo={p} disabled={saving} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </div>
  );
}
