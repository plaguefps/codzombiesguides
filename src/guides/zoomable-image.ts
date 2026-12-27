import type { Html } from "effect/ui/html"
import { cn } from "cn"
import { FeaturedImage, type FeaturedImageOptions } from "@/components/featured-image"
import { ZoomImage } from "@/guides/zoom-image"

/** For the description of a viewer, which only screen readers hear. */
export const ZOOM_HELP = "Press plus or minus to zoom the image, and zero to fit it again."

export interface ZoomableImageOptions<M> extends Omit<FeaturedImageOptions<M>, "frame"> {
	/** Whether this is the image the viewer shows. One it doesn't show goes back to its fitted size. */
	readonly isShown: boolean
}

/** The image of a viewer that a click closes, which the reader can zoom and drag. */
export const ZoomableImage = <M>(h: Html.H<M>, { isShown, ...options }: ZoomableImageOptions<M>) =>
	FeaturedImage(h, {
		...options,
		frame: picture =>
			h.div
				.class(
					cn(
						"group/zoom relative w-full cursor-zoom-out overflow-hidden rounded-lg select-none data-zoomed:cursor-grab data-zoomed:touch-pinch-zoom data-zoomed:data-dragging:cursor-grabbing",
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
						.children("Scroll to zoom"),
				),
	})
