import type { Slot } from "@/types/ui"
import type { Html } from "effect/ui/html"
import { cn } from "cn"
import { X } from "lucide"
import { FeaturedImage, type FeaturedImageOptions } from "@/components/featured-image"
import { Icon } from "@/components/icons/icon"
import { Button } from "@/components/ui/button"
import { viewerAction } from "@/guides/viewer-action"
import { ZoomImage } from "@/guides/zoom-image"

/** For the description of a viewer, which only screen readers hear. */
export const ZOOM_HELP = "Press plus or minus to zoom the image, and zero to fit it again."

export interface ZoomableImageOptions<M> extends Omit<FeaturedImageOptions<M>, "frame"> {
	/** Whether this is the image the viewer shows. One it doesn't show goes back to its fitted size. */
	readonly isShown: boolean
}

/**
 * Whether a guide's image opens a viewer when pressed. It takes a mouse or trackpad, as a pinch zooms
 * the page on a touch screen, and a window that the image doesn't already fill.
 */
export const opensViewer = cn("pointer-events-none md:pointer-fine:pointer-events-auto")

/** For what an image that opens no viewer has instead. */
export const hiddenWithViewer = cn("md:pointer-fine:hidden")

/** The buttons above a viewer's corner, clear of the picture, where a click zooms. The last closes it. */
export const ViewerActions = <M>(h: Html.H<M>, onClose: M, ...before: ReadonlyArray<Slot<M>>) =>
	h.div.class(cn("absolute -top-10 right-0 flex gap-2")).children(
		...before,
		Button(h, { variant: "outline", size: "icon", class: viewerAction })
			.on("click", onClose)
			.children(Icon(h, X), h.span.class(cn("sr-only")).children("Close")),
	)

/** The image of a viewer, which the reader can zoom and drag. */
export const ZoomableImage = <M>(h: Html.H<M>, { isShown, ...options }: ZoomableImageOptions<M>) =>
	FeaturedImage(h, {
		...options,
		frame: picture =>
			h.div
				.class(
					cn(
						"group/zoom relative w-full cursor-zoom-in touch-manipulation overflow-hidden rounded-lg select-none data-zoomed:cursor-zoom-out data-zoomed:touch-pinch-zoom data-zoomed:data-dragging:cursor-grabbing",
					),
				)
				.onMount(ZoomImage({ isShown }))
				.children(
					picture,
					h.span
						.class(
							cn(
								"pointer-events-none absolute right-3 bottom-3 hidden rounded-full bg-black/65 px-3 py-1 text-xs font-medium text-white pointer-fine:block",
								// Shown as the viewer opens, then out of the way.
								"animate-out delay-2500 duration-500 fade-out-0 fill-mode-forwards group-data-zoomed/zoom:invisible",
							),
						)
						.attr("aria-hidden", "true")
						.children("Click or scroll to zoom"),
				),
	})
