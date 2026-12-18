"""Pattern card: serve the dashboard card and the library data it previews.

The card draws each pattern from its own settings (colors, animation, speed,
brightness, direction, background color and the animation's extra
parameters), so it needs those settings rather than names alone. Two
read-only websocket commands provide them to any signed-in user; playing a
pattern goes through the existing ``play_content`` action.
"""

from __future__ import annotations

from copy import deepcopy
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er

from .const import DOMAIN

CARD_FILE = Path(__file__).parent / "frontend" / "gemstone-pattern-card.js"
CARD_URL = f"/{DOMAIN}/gemstone-pattern-card.js"

# Only the fields that describe how a pattern looks. Everything else the
# vendor returns (uploader, timestamps, badges) stays on the server.
PATTERN_KEYS = (
    "id",
    "referencePatternId",
    "name",
    "colors",
    "animation",
    "speed",
    "brightness",
    "direction",
    "backgroundColor",
    "extraParameters",
)

_DATA_KEY = f"{DOMAIN}_dashboard"


async def async_setup_dashboard(hass: HomeAssistant, version: str) -> None:
    """Register the card file and its websocket commands once per start."""
    if hass.data.get(_DATA_KEY):
        return
    hass.data[_DATA_KEY] = True
    websocket_api.async_register_command(hass, ws_library)
    websocket_api.async_register_command(hass, ws_now_playing)
    if hass.http is not None:
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(CARD_FILE), cache_headers=False)]
        )
    if "frontend" in hass.config.components:
        # Loaded on every dashboard, so the card needs no manual resource entry.
        add_extra_js_url(hass, f"{CARD_URL}?v={version}")


def pattern_summary(data: Any, name: str | None = None) -> dict[str, Any] | None:
    """Return a copy of the drawing settings of one pattern."""
    if not isinstance(data, dict):
        return None
    result = {key: deepcopy(data[key]) for key in PATTERN_KEYS if key in data}
    if name:
        result["name"] = name
    if not isinstance(result.get("colors"), list):
        result["colors"] = []
    return result


def _controller(hass: HomeAssistant, entity_id: str):
    """Return (coordinator, device_id) for a whole-controller light."""
    entity = er.async_get(hass).async_get(entity_id)
    if not entity or entity.platform != DOMAIN or not entity.config_entry_id:
        return None
    entry = hass.config_entries.async_get_entry(entity.config_entry_id)
    coordinator = getattr(entry, "runtime_data", None)
    if coordinator is None:
        return None
    for device_id in coordinator.device_ids:
        if entity.unique_id == f"{device_id}_light":
            return coordinator, device_id
    return None


def _pixel_count(coordinator, device_id: str) -> int | None:
    """Return the controller's total pixels, if it has reported them."""
    hub = coordinator.device_info_raw(device_id).get("hub") or {}
    counts = coordinator.settings(device_id).get("pixelCount") or hub.get("pixelCount")
    if isinstance(counts, int):
        return counts
    if isinstance(counts, list) and all(isinstance(c, int) for c in counts):
        return sum(counts) or None
    return None


def library_payload(coordinator, device_id: str) -> dict[str, Any]:
    """Build the card's view of the library and the account's own patterns."""
    folders = []
    for folder_id, entries in coordinator._library.items():
        info = coordinator._library_folders.get(folder_id) or {}
        patterns = [
            summary
            for entry in entries
            if (summary := pattern_summary(entry.get("data"), entry.get("name")))
        ]
        if not patterns:
            continue
        color = info.get("backgroundColor")
        folders.append(
            {
                "id": folder_id,
                "name": info.get("folderName") or info.get("name") or "Patterns",
                "category": info.get("category") or "other",
                "icon": info.get("icon") if isinstance(info.get("icon"), str) else None,
                "color": color if isinstance(color, int) else None,
                "patterns": patterns,
            }
        )
    own = [
        summary
        for item in coordinator.patterns()
        if (summary := pattern_summary(item.get("data", item), item.get("name")))
    ]
    return {
        "folders": folders,
        "own_patterns": own,
        "pixel_count": _pixel_count(coordinator, device_id),
    }


def now_playing_payload(coordinator, device_id: str) -> dict[str, Any]:
    """Describe what the controller is showing, in the card's terms."""
    state = coordinator.device_state(device_id)
    result: dict[str, Any] = {"on": bool(state.get("onState"))}
    if pattern := pattern_summary(state.get("pattern")):
        result.update(kind="pattern", pattern=pattern)
    elif isinstance(state.get("architectural"), dict):
        result.update(kind="design", name=state["architectural"].get("name"))
    elif isinstance(state.get("playlist"), dict):
        result.update(kind="playlist", name=state["playlist"].get("name"))
    elif isinstance(color_b := state.get("colorB"), dict) or state.get("color"):
        value = (color_b or {}).get("value", state.get("color"))
        result.update(kind="color", color=value)
    return result


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/library",
        vol.Required("entity_id"): cv.entity_id,
    }
)
@callback
def ws_library(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Send the library with every pattern's drawing settings."""
    found = _controller(hass, msg["entity_id"])
    if found is None:
        connection.send_error(
            msg["id"], "not_found", "Choose a loaded Gemstone controller light"
        )
        return
    connection.send_result(msg["id"], library_payload(*found))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/now_playing",
        vol.Required("entity_id"): cv.entity_id,
    }
)
@callback
def ws_now_playing(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Send the full settings of whatever the controller is playing."""
    found = _controller(hass, msg["entity_id"])
    if found is None:
        connection.send_error(
            msg["id"], "not_found", "Choose a loaded Gemstone controller light"
        )
        return
    connection.send_result(msg["id"], now_playing_payload(*found))
