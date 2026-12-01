"use client"

// ============================================
// T7-F3 — Product image in Caja (presentation only)
// ============================================
// Shows the image ALREADY stored for the product (Producto.imagenUrl, uploaded
// by the existing owner flow to Cloudinary at most 800 px wide). Nothing new
// is uploaded, stored or processed: Cloudinary derives the thumbnail on
// delivery from the original, which is never modified.
//   - ONE derived size for every Caja surface (grid, variant picker, cart,
//     ambiguous barcode) → each image is downloaded once and then served from
//     the browser / CDN cache.
//   - object-contain inside a fixed box: vertical garments and horizontal
//     dishes are shown whole, never cropped or stretched, and every row keeps
//     the same height whatever the original proportions.
//   - Lazy + async decoding; the box reserves its size (no layout jump).
//   - If the thumbnail fails it retries the original once, then shows the
//     placeholder. The image never blocks or intercepts a tap: selling,
//     searching and scanning work whether or not it loaded.

import { useState } from "react"
import { Package } from "lucide-react"
import { cn } from "@/lib/utils"

export const CAJA_MINIATURA_TRANSFORMACION = "c_limit,w_320,h_320,f_auto,q_auto"
const MARCA_CLOUDINARY = "/image/upload/"

/** Cloudinary delivery thumbnail for an existing image URL; any other URL is returned untouched. */
export function urlMiniaturaCaja(url: string | null | undefined): string | null {
  const limpia = url?.trim()
  if (!limpia) return null
  let parsed: URL
  try {
    parsed = new URL(limpia)
  } catch {
    return limpia // local /uploads/… path: served as it is today
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "res.cloudinary.com" || parsed.search || parsed.hash) return limpia
  const i = parsed.pathname.indexOf(MARCA_CLOUDINARY)
  if (i < 0) return limpia
  const resto = parsed.pathname.slice(i + MARCA_CLOUDINARY.length)
  if (!resto || resto.startsWith(`${CAJA_MINIATURA_TRANSFORMACION}/`)) return limpia
  parsed.pathname = `${parsed.pathname.slice(0, i + MARCA_CLOUDINARY.length)}${CAJA_MINIATURA_TRANSFORMACION}/${resto}`
  return parsed.toString()
}

export function ProductoMiniatura({
  src,
  alt,
  className,
  iconClassName,
}: {
  src: string | null | undefined
  alt: string
  className?: string
  iconClassName?: string
}) {
  const original = src?.trim() || null
  const miniatura = urlMiniaturaCaja(original)
  const [fallidas, setFallidas] = useState<string[]>([])
  const actual = [miniatura, original].find((u): u is string => !!u && !fallidas.includes(u)) ?? null
  return (
    <div className={cn("flex items-center justify-center overflow-hidden bg-muted", className)} data-testid="caja-miniatura">
      {actual ? (
        <img
          key={actual}
          src={actual}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFallidas((prev) => (prev.includes(actual) ? prev : [...prev, actual]))}
          className="pointer-events-none h-full w-full object-contain"
        />
      ) : (
        <Package aria-hidden="true" className={cn("h-6 w-6 text-muted-foreground", iconClassName)} />
      )}
    </div>
  )
}
