import type { MapConfigLayer } from "@/data/interactive-map"
import type { MapSettings } from "@/map/settings"
import type { Html } from "effect/ui/html"
import { cn } from "cn"
import { Array as Arr } from "effect"
import { PopoverTrigger } from "effect/ui/kit"
import { POPUP_ID } from "@/map/drive-map"
import { markerIconSize } from "@/map/markers"
import { iconOf, isLabel, placesOf, type Place } from "@/map/places"
import { boundsOf, type Box, type ImageSize } from "@/map/view"

/** An area with no markers in it zooms to this share of the image around its name. */
const AREA_FALLBACK = 0.05

const at = ({ x, y }: { readonly x: number; readonly y: number }) => `--x:${x};--y:${y}`

const boxAttribute = ({ minX, minY, maxX, maxY }: Box) => `${minX},${minY},${maxX},${maxY}`

/**
 * The box an area's name zooms to: around every marker in it, hidden ones included, so the area
 * frames the same way whatever the filters show.
 */
export const areaBoxOf = (layer: MapConfigLayer, size: ImageSize, name: Place): Box => {
	// A town's box takes in its buildings and what's in them.
	const members = Arr.filter(placesOf(layer), place => place.areas.includes(name.marker.id))

	if (members.length > 0) return boundsOf([name, ...members], size)
	const reach = { x: AREA_FALLBACK * size.width, y: AREA_FALLBACK * size.height }

	return {
		minX: name.x * size.width - reach.x,
		minY: name.y * size.height - reach.y,
		maxX: name.x * size.width + reach.x,
		maxY: name.y * size.height + reach.y,
	}
}

interface MapMarkersOptions {
	readonly layer: MapConfigLayer
	readonly size: ImageSize
	/** The places the filters show. */
	readonly places: ReadonlyArray<Place>
	/** The marker whose popup is open. */
	readonly openPlace: string | null
	readonly settings: MapSettings
}

/**
 * The names and markers on the map. The map is one Tab stop: a press reaches these, and the search
 * beside it reaches them from the keyboard.
 */
export const MapMarkers = <M>(
	h: Html.H<M>,
	{ layer, size, places, openPlace, settings }: MapMarkersOptions,
) => {
	const markerButton = (
		kind: "area" | "marker",
		place: { readonly x: number; readonly y: number },
	) =>
		h.button.attrs({
			"data-slot": "map-marker",
			"data-kind": kind,
			tabindex: "-1",
			style: at(place),
		})

	const areaName = (place: Place) =>
		markerButton("area", place)
			.key(place.key)
			.id(place.key)
			.class(cn("cursor-pointer px-2 py-1 text-sm font-medium whitespace-nowrap text-white"))
			.attrs({
				type: "button",
				"data-map-action": "fit",
				"data-map-box": boxAttribute(areaBoxOf(layer, size, place)),
			})
			.children(place.marker.title)

	const marker = (place: Place) => {
		const px = markerIconSize(place.marker, settings.iconSize)

		return PopoverTrigger(h, {
			element: markerButton("marker", place)
				.key(place.key)
				.id(place.key)
				.attrs({ "aria-label": place.name, style: `${at(place)};--size:${px}` })
				.class(
					cn(
						"cursor-pointer rounded-md outline-none focus-visible:ring-[calc(3px/var(--shrink))] focus-visible:ring-ring",
					),
				),
			props: { open: openPlace === place.key, popupId: POPUP_ID },
		}).children(
			h.img.attrs({
				src: iconOf(place.marker),
				alt: "",
				width: String(px),
				height: String(px),
				// The map image comes first. Icons share what bandwidth it leaves.
				fetchpriority: "low",
				draggable: "false",
			}),
		)
	}

	return Arr.map(places, place => (isLabel(place) ? areaName(place) : marker(place)))
}
