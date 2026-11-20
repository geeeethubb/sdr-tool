/** Test shim for `next/link` in the browser harness (tests/browser-harness.ts): a plain anchor. */
import { forwardRef, type AnchorHTMLAttributes } from "react";

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string | { pathname?: string };
  prefetch?: unknown;
  replace?: unknown;
  scroll?: unknown;
};

const Link = forwardRef<HTMLAnchorElement, Props>(function Link({ href, prefetch, replace, scroll, ...rest }, ref) {
  void prefetch;
  void replace;
  void scroll;
  return <a ref={ref} href={typeof href === "string" ? href : (href.pathname ?? "")} {...rest} />;
});

export default Link;
