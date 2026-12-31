import type { Drawn } from "@/types/ui"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { cn } from "cn"
import { Array as Arr } from "effect"
import { ToastProvider } from "effect/ui/kit"
import { CircleAlert, CircleCheck, X } from "lucide"
import { Icon } from "@/components/icons/icon"
import { buttonClass } from "@/components/ui/button"
import { SUBSCRIBE_TOAST } from "@/forms/form-toast"

/**
 * Draws a page whose components can send toasts. `page` places them: they stack in the bottom right
 * corner, and the newsletter's in the middle, under the form that sent it.
 */
export const ToastLayer = <M, R>(h: Html.H<M>, page: (toasts: Drawn<M>) => View.Content<M, R>) =>
	ToastProvider(h, {
		props: { limit: 3, swipeDirections: ["down", "right"] },
		view: toasts =>
			page(
				toasts
					.viewport(
						h.div.class(
							cn(
								"pointer-events-none fixed inset-x-4 top-auto bottom-4 m-0 h-0 w-auto overflow-visible border-0 bg-transparent p-0 outline-none sm:inset-x-6 sm:bottom-6",
							),
						),
					)
					.children(
						...Arr.map(toasts.toasts, toast =>
							toasts
								.root({
									toast,
									element: h.div.class(
										cn(
											"pointer-events-auto absolute bottom-0 z-[calc(10-var(--toast-index))] flex w-full touch-none items-start gap-2.5 rounded-lg p-3 text-sm wrap-anywhere text-popover-foreground shadow-lg ring-1 outline-none sm:w-89",
											// `--away` is how far a toast is from its place as it enters or leaves.
											"translate-x-(--toast-swipe-movement-x,0px) translate-y-[calc(var(--toast-swipe-movement-y,0px)-var(--rest)+var(--away))] scale-[calc(1-var(--toast-index)*0.05)] transition-[translate,scale,opacity] duration-400 ease-[cubic-bezier(0.23,1,0.32,1)] [--away:0px] [--rest:calc(var(--toast-index)*14px)]",
											"data-expanded:scale-100 data-expanded:[--rest:calc(var(--toast-offset-y)+var(--toast-index)*14px)]",
											// Fills the gap above, so the stack stays open as the pointer crosses it.
											"before:absolute before:inset-x-0 before:bottom-full before:hidden before:h-3.5 data-expanded:before:block",
											"data-ending-style:opacity-0 data-ending-style:duration-200 data-limited:opacity-0 data-starting-style:opacity-0 motion-safe:data-starting-style:[--away:100%]",
											// A toast swiped to the right keeps going that way.
											"motion-safe:data-ending-style:not-data-[swipe-direction=right]:[--away:100%] motion-safe:data-[swipe-direction=right]:translate-x-[calc(var(--toast-swipe-movement-x,0px)+100%)]",
											"focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-opacity",
											toast.type === "success"
												? "bg-toast-success ring-toast-success-border"
												: "bg-toast-error ring-toast-error-border",
											toast.id === SUBSCRIBE_TOAST ? "inset-x-0 mx-auto" : "right-0",
										),
									),
								})
								.children(
									h.span
										.class(
											cn(
												"flex h-5 shrink-0 items-center",
												toast.type === "success" ? "text-success" : "text-destructive",
											),
										)
										.children(
											Icon(h, toast.type === "success" ? CircleCheck : CircleAlert, cn("size-4")),
										),
									h.div.class(cn("flex min-w-0 flex-1 flex-col gap-0.5")).children(
										toasts
											.title({ toast, element: h.div.class(cn("font-medium")) })
											.children(toast.title),
										toast.description !== undefined &&
											toasts
												.description({
													toast,
													element: h.div.class(cn("text-popover-foreground/68")),
												})
												.children(toast.description),
									),
									toasts
										.close({
											toast,
											element: h.button
												.class(
													buttonClass({
														variant: "ghost",
														size: "icon-xs",
														// The `after` box widens the target to 40px without widening the button.
														class: cn(
															"relative -my-0.5 -mr-0.5 text-popover-foreground/68 after:absolute after:-inset-2 hover:bg-foreground/8 dark:hover:bg-foreground/8",
														),
													}),
												)
												.attrs({ type: "button", "aria-label": "Close toast" }),
										})
										.children(Icon(h, X)),
								),
						),
					),
			),
	})
