import type { View } from "effect/ui"
import { Schema } from "effect"
import { Html, type HtmlHead } from "effect/ui/html"

interface StaticPage<R> {
	readonly name: string
	readonly head: ReadonlyArray<HtmlHead.Entry>
	readonly view: <M>(h: Html.H<M>) => View.Content<M, R>
}

/** A page that keeps no state of its own. */
export const staticPage = <R>({ name, head, view }: StaticPage<R>) =>
	Html.component({ name, model: Schema.Null, message: Schema.Never }).make({
		init: () => null,
		update: $ => $.model,
		head: () => head,
		view: h => view(h),
	})
