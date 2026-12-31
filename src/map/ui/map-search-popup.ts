import type { MapConfig } from "@/data/interactive-map"
import { cn } from "cn"
import { Array as Arr, Option, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Autocomplete, Popover, VirtualList, VirtualListScrollTo } from "effect/ui/kit"
import { Search } from "lucide"
import { Icon } from "@/components/icons/icon"
import { isShown } from "@/map/filters"
import { mapConfigs } from "@/map/map-config-query"
import { shownLayer } from "@/map/markers"
import { placesOf } from "@/map/places"
import { searchEntriesOf, searchFor, type SearchEntry } from "@/map/search"
import { MapRoute } from "@/map/toggle-filter"
import { PressMethod } from "@/map/ui/map-search"
import { scrollToResult } from "@/search/scroll-to-result"
import { capitalize } from "@/utils/format"

export const MapSearchPopupEvents = UiSchema.TaggedEnum({
	RequestedClose: {},
	Chose: {},
	Picked: { key: Schema.String },
})

const Message = UiSchema.TaggedEnum({
	RequestedClose: {},
	UpdatedQuery: { query: Schema.String },
	Highlighted: { key: Schema.NullOr(Schema.String), index: Schema.Finite, reveal: Schema.Boolean },
	PickedResult: { label: Schema.String },
	Settled: { open: Schema.Boolean },
})

const entriesOf = (config: MapConfig, route: MapRoute): ReadonlyArray<SearchEntry> => {
	const places = placesOf(shownLayer(config, route))

	const shown = new Set(
		Arr.flatMap(places, ({ key, filterId }) => (isShown(route.search, filterId) ? [key] : [])),
	)

	return Arr.filter(
		searchEntriesOf(places, place => capitalize(place.filterId)),
		({ value }) => shown.has(value),
	)
}

export const MapSearchPopup = Html.component({
	name: "MapSearchPopup",
	props: Schema.Struct({
		route: MapRoute,
		config: mapConfigs.schema,
		open: Schema.Boolean,
		id: Schema.String,
		triggerId: Schema.String,
		instant: Schema.Boolean,
		openMethod: Schema.NullOr(PressMethod),
	}),
	model: Schema.Struct({
		query: Schema.String,
		/** The result picked while this closes. A marker's popup can only take focus after. */
		picked: Schema.NullOr(Schema.String),
		highlighted: Schema.Finite,
		scroll: Schema.NullOr(VirtualListScrollTo),
	}),
	message: Message,
	events: MapSearchPopupEvents,
	restore: false,
}).make({
	init: () => ({ query: "", picked: null, highlighted: -1, scroll: null }),
	update: {
		RequestedClose: $ => $.emit(MapSearchPopupEvents.RequestedClose()),
		UpdatedQuery: ($, { query }) => $.evolve({ query }),
		Highlighted: ($, { key, index, reveal }) =>
			$.evolve({
				highlighted: index,
				scroll:
					key === null || !reveal
						? $.model.scroll
						: scrollToResult({ key, index, from: $.model.highlighted, last: $.model.scroll }),
			}),
		PickedResult: ($, { label }) =>
			Option.match(
				Arr.findFirst(entriesOf($.props.config, $.props.route), entry => entry.label === label),
				{
					onNone: () => $.model,
					onSome: ({ value }) => $.evolve({ picked: value }).emit(MapSearchPopupEvents.Chose()),
				},
			),
		Settled: ($, { open }) => {
			if (open) return $.model
			const { picked } = $.model
			const reset = $.evolve({ query: "", picked: null, highlighted: -1, scroll: null })

			return picked === null ? reset : reset.emit(MapSearchPopupEvents.Picked({ key: picked }))
		},
	},
	view: (h, { query, scroll }) => {
		const { open, id, triggerId, instant, openMethod } = h.props

		return Popover(h, {
			key: "search",
			props: {
				open,
				id,
				triggerId,
				openMethod,
				side: "bottom",
				align: "start",
				sideOffset: 6,
				positionMethod: "fixed",
				collisionPadding: { top: 72, right: 16, bottom: 8, left: 16 },
			},
			onEmit: {
				RequestedOpen: () => undefined,
				RequestedClose: () => Message.RequestedClose(),
				Settled: ({ open }) => Message.Settled({ open }),
			},
			view: popover => {
				const panel = () => {
					const entries = entriesOf(h.props.config, h.props.route)
					const found = searchFor(entries, query)
					const item = ({ value, label }: SearchEntry) => ({ value, label })

					return Autocomplete(h, {
						props: {
							open: true,
							inline: true,
							value: query,
							items: Arr.map(entries, item),
							filteredItems: Arr.map(found, item),
							autoHighlight: true,
							virtualized: true,
						},
						onEmit: {
							RequestedOpen: () => undefined,
							// A pick asks to change the text, then to close. With the whole label typed there is
							// nothing to change, so only the close tells of it.
							RequestedClose: ({ reason }) => {
								if (reason === "item-press") return Message.PickedResult({ label: query })

								// The list takes Escape for itself, so the popover around it doesn't hear it.
								return reason === "escape-key" ? Message.RequestedClose() : undefined
							},
							Updated: ({ value, reason }) =>
								reason === "item-press"
									? Message.PickedResult({ label: value })
									: Message.UpdatedQuery({ query: value }),
							// The pointer is already on what it highlights.
							Highlighted: ({ value, index, reason }) =>
								Message.Highlighted({ key: value, index, reveal: reason !== "pointer" }),
							Settled: () => undefined,
						},
						view: search =>
							h.div.class(cn("contents")).children(
								h.div.class(cn("flex h-10 items-center gap-2 border-b px-3")).children(
									Icon(h, Search, cn("size-4 shrink-0 text-muted-foreground")),
									search.input(
										// Named, as a tap would otherwise focus the box around it.
										popover.initialFocus(
											h.input
												.class(
													cn(
														"h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm",
													),
												)
												.attrs({
													type: "text",
													placeholder: "Search the map",
													"aria-label": "Search areas and markers",
													autocomplete: "off",
													enterkeyhint: "search",
												}),
										),
									),
								),
								search
									.empty(h.div.class(cn("p-4 text-center text-sm text-muted-foreground empty:p-0")))
									.children("Nothing on this map matches"),
								VirtualList(h, {
									props: {
										count: found.length,
										// Measured, as a long name wraps.
										itemSize: 28,
										keys: Arr.map(found, ({ value }) => value),
										initialCount: 14,
										overscan: 4,
										dataset: query,
										scrollTo: scroll ?? undefined,
									},
									view: virtual =>
										search
											.list(
												virtual.viewport(
													h.div.class(
														cn(
															"max-h-[min(20rem,calc(var(--available-height)-3rem))] overflow-y-auto overscroll-contain not-data-empty:p-1",
														),
													),
												),
											)
											.children(
												virtual.list(h.div.attr("role", "none")).children(
													...Arr.map(virtual.items, index => {
														const { value, label, kind } = found[index]!

														// The option is inside, so the row says nothing of its own.
														return virtual
															.item({ element: h.div.key(value).attr("role", "none"), index })
															.children(
																search
																	.item({
																		element: h.div.class(
																			cn(
																				"flex min-h-7 cursor-default items-center rounded-md py-1 pr-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-10",
																				kind === "area"
																					? "pl-2 font-medium"
																					: "pl-5 text-foreground/80",
																			),
																		),
																		value,
																	})
																	.children(label),
															)
													}),
												),
											),
								}),
								search
									.status(h.div.class(cn("sr-only")))
									.children(`${found.length} ${found.length === 1 ? "result" : "results"}`),
							),
					})
				}

				return h.div
					.class(cn("contents"))
					.children(
						popover
							.portal(h.div.class(cn("popup-layer")))
							?.children(
								popover
									.positioner(h.div.class(cn("z-50")))
									.children(
										popover
											.popup(
												h.div.class(
													cn(
														"w-[calc(100vw-2rem)] origin-(--transform-origin) overflow-clip rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none sm:w-80",
														!instant &&
															"duration-150 ease-out data-closed:animate-out data-closed:duration-100 data-closed:fade-out-0 data-closed:zoom-out-95 data-instant:animate-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95",
													),
												),
											)
											.children(
												popover.title(h.h2.class(cn("sr-only"))).children("Search the map"),
												panel(),
											),
									),
							),
					)
			},
		})
	},
})
