import { Fragment, createElement, type ReactNode } from "react";
import { prerenderToNodeStream } from "react-dom/static";

/**
 * Server-renders a page or component to HTML like renderToStaticMarkup(), but waits for async
 * server components inside it (Header reads the sidebar cookie and the Requests count, as Next's
 * server render does). React's streaming renderer marks text and Suspense boundaries with HTML
 * comments that renderToStaticMarkup() never writes; they're removed, so the output matches. Any
 * error while rendering is thrown (none is swallowed into a fallback).
 */
export async function renderHtml(node: ReactNode | Promise<ReactNode>): Promise<string> {
  const errors: unknown[] = [];
  const { prelude } = await prerenderToNodeStream(createElement(Fragment, null, await node), { onError: (error) => void errors.push(error) });
  let html = "";
  for await (const chunk of prelude) html += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
  if (errors.length > 0) throw errors[0];
  return plainNumbers(html.replace(/<!--[\s\S]*?-->/g, ""));
}

/** A rolling number (RollingNumber) read as the plain text it holds, so tests match what the page says. */
export function plainNumbers(html: string): string {
  return html.replace(/<span class="rolling-number"><span class="rolling-number-text">([^<]*)<\/span><\/span>/g, "$1");
}
