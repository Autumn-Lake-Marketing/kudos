import { ImageResponse } from "next/og";
import { createElement } from "react";
import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { brandedQrSvg, brandedSize } from "@/lib/qr/image";
import { downloadName, qrImageInputs } from "@/lib/qr/render";

export const dynamic = "force-dynamic";

/**
 * GET …/qr.png: the branded QR code as a PNG download (admins only), drawn from the same SVG. The
 * PNG renderer draws PNG and JPEG logos; a WebP logo becomes the brand name's first letter.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await assertAdmin();
  } catch (error) {
    if (error instanceof NotAdminError) return new Response("Not found", { status: 404 });
    throw error;
  }
  const { id } = await params;
  const store = await getUserStore();
  const code = await store.getQrCode(id);
  if (!code) return new Response("Not found", { status: 404 });
  const inputs = await qrImageInputs(store, code, new URL(request.url).origin);
  if (!inputs) return new Response("Not found", { status: 404 });
  const svg = brandedQrSvg({
    url: inputs.url,
    brand: inputs.brand,
    logoDataUri: inputs.logoIsWebp ? null : inputs.logoDataUri,
    initial: inputs.logoIsWebp ? inputs.brand.name : null,
  });
  const { width, height } = brandedSize(inputs.url);
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  return new ImageResponse(createElement("div", { style: { display: "flex", width, height } }, createElement("img", { src, width, height, alt: "" })), {
    width,
    height,
    headers: {
      "cache-control": "private, no-store",
      "content-disposition": `attachment; filename="${downloadName(code.label, "png")}"`,
    },
  });
}
