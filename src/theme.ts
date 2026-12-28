import { Effect, Schema } from "effect"
import { Command } from "effect/ui"
import { THEME_COLOR_OVERRIDE_ID, THEME_COLORS } from "@/utils/constants"

const applyTheme = (theme: "light" | "dark") => {
	const root = document.documentElement

	root.classList.add("theme-switching")
	root.classList.toggle("dark", theme === "dark")
	// Flush styles while transitions are off, then turn them back on.
	window.getComputedStyle(root).getPropertyValue("color")
	requestAnimationFrame(() => root.classList.remove("theme-switching"))

	const override = document.getElementById(THEME_COLOR_OVERRIDE_ID)
	const meta = override ?? document.createElement("meta")

	meta.id = THEME_COLOR_OVERRIDE_ID
	meta.setAttribute("name", "theme-color")
	meta.setAttribute("content", THEME_COLORS[theme])

	if (override === null) document.head.prepend(meta)
}

/**
 * Switches between light and dark, and remembers the choice. The `dark` class on `<html>` is the
 * only state: the script in `index.html` sets it before the first paint, and the classes read it.
 *
 * `fade` crossfades two pictures of the page. Safari leaves `backdrop-filter` out of them, so a page
 * blurred behind the mobile menu would turn sharp until the fade ends.
 */
export const ToggleTheme = Command.make(
	"ToggleTheme",
	{ args: { fade: Schema.Boolean } },
	({ fade }) =>
		Effect.sync(() => {
			const theme = document.documentElement.classList.contains("dark") ? "light" : "dark"
			localStorage.setItem("theme", theme)

			if (fade && "startViewTransition" in document)
				document.startViewTransition(() => applyTheme(theme))
			else applyTheme(theme)
		}),
)
