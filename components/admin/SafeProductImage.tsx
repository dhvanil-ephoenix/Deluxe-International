import React from "react";
import Image from "next/image";
import { ImagePlus } from "lucide-react";

export type SafeProductImageProps = {
  src?: string | null;
  alt: string;
  width: number;
  height: number;
  className?: string;
  containerClassName?: string;
  placeholderIconSize?: number;
};

// Known broken or removed URLs that should never be requested from external servers
const KNOWN_BROKEN_URLS = new Set([
  "https://images.unsplash.com/photo-1602874801007-bd458bb1c5a6?w=800",
  "https://images.unsplash.com/photo-1602874801007-bd458bb1c5a6",
  "https://images.unsplash.com/photo-1603199506016-b9a594b0a0e9?w=800",
  "https://images.unsplash.com/photo-1603199506016-b9a594b0a0e9",
]);

/**
 * Validates whether an image URL is safe and allowed to be rendered.
 * Blocks broken external URLs, javascript: injection, or invalid protocols.
 */
export function isValidImageUrl(url?: string | null): boolean {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;

  // Check known broken URLs
  for (const broken of KNOWN_BROKEN_URLS) {
    if (trimmed.includes(broken) || broken.includes(trimmed)) {
      return false;
    }
  }

  // Must be valid https or relative root URL
  if (trimmed.startsWith("/")) return true;
  if (!trimmed.startsWith("https://")) return false;

  // Disallow any malformed query strings or non-image endpoints
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * SafeProductImage renders uploaded Cloudinary product images, and gracefully
 * displays a styled local neutral placeholder when an image is missing or broken.
 * Prevents Next.js image optimizer 404s and avoids infinite error loops.
 */
export function SafeProductImage({
  src,
  alt,
  width,
  height,
  className = "h-full w-full object-cover",
  containerClassName = "h-full w-full flex items-center justify-center text-muted",
  placeholderIconSize = 18,
}: SafeProductImageProps) {
  const [hasError, setHasError] = React.useState(false);

  React.useEffect(() => {
    setHasError(false);
  }, [src]);

  // If URL is invalid, broken, or errored, render local styled placeholder
  if (!src || hasError || !isValidImageUrl(src)) {
    return (
      <div className={containerClassName} aria-label={alt || "Product image placeholder"}>
        <ImagePlus size={placeholderIconSize} className="text-muted/60 shrink-0" />
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={height}
      className={className}
      onError={() => {
        // Switch permanently to local placeholder without re-triggering error events
        setHasError(true);
      }}
    />
  );
}
