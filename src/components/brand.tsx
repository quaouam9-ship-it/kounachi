import Link from "next/link";
import { IconLogo } from "./icons";

export function Brand({ href = "/dashboard", className = "" }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={`brand ${className}`}>
      <span className="brand-mark"><IconLogo /></span>
      <span>Finance <small>AI</small></span>
    </Link>
  );
}
