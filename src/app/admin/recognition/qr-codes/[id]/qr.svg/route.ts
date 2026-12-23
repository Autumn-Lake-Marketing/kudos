import { assertAdmin, NotAdminError } from "@/lib/auth/guards";
import { getUserStore } from "@/lib/data";
import { brandedQrSvg } from "@/lib/qr/image";
import { downloadName, qrImageInputs } from "@/lib/qr/render";

export const dynamic = "force-dynamic";

/**
 * GET …/qr.svg: the branded QR code as SVG (admins only; read with the admin's own session). With
 * ?download=1 it's a download. Never cached: the code's token can change (rotate).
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
  const svg = brandedQrSvg({ url: inputs.url, brand: inputs.brand, logoDataUri: inputs.logoDataUri });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "private, no-store",
      // The SVG has no script, but a sandbox keeps it inert if it's ever opened on its own.
      "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
      ...(download ? { "content-disposition": `attachment; filename="${downloadName(code.label, "svg")}"` } : {}),
    },
  });
}
