"""The pattern card gets drawing settings, never vendor account metadata."""

import json
import re
from pathlib import Path

from homeassistant.helpers import entity_registry as er

from custom_components.gemstone_lights.dashboard import (
    CARD_FILE,
    pattern_summary,
    ws_library,
    ws_now_playing,
)


class Connection:
    """Record what a websocket command sends back to the browser."""

    def __init__(self):
        self.replies = []

    def send_result(self, msg_id, result):
        self.replies.append({"id": msg_id, "success": True, "result": result})

    def send_error(self, msg_id, code, message):
        self.replies.append(
            {
                "id": msg_id,
                "success": False,
                "error": {"code": code, "message": message},
            }
        )


def _light(hass):
    return er.async_get(hass).async_get_entity_id(
        "light", "gemstone_lights", "hub_light"
    )


def _ask(hass, handler, entity_id):
    connection = Connection()
    handler(hass, connection, {"id": 1, "type": "x", "entity_id": entity_id})
    # The reply must survive the JSON trip to the browser unchanged.
    return json.loads(json.dumps(connection.replies[-1]))


async def test_library_sends_each_patterns_drawing_settings(hass, loaded_entry):
    # Given a library pattern that also carries vendor bookkeeping fields.
    loaded_entry._library["folder"][0]["data"].update(
        speed=200,
        backgroundColor=95530,
        extraParameters={"0": {"name": "On Length", "value": 2}, "version": 0},
        uploaderId="someone",
        createdAt=1716934884,
    )
    loaded_entry._library_folders["folder"].update(
        icon="christmas_tree", backgroundColor=4294115301, uploaderId="someone"
    )
    # When the card asks for the library of the controller light.
    reply = _ask(hass, ws_library, _light(hass))
    # Then every folder arrives with its icon, color and patterns' drawing settings only.
    assert reply["success"]
    folder = reply["result"]["folders"][0]
    assert folder == {
        "id": "folder",
        "name": "Christmas",
        "category": "holidays",
        "icon": "christmas_tree",
        "color": 4294115301,
        "patterns": [
            {
                "name": "Holiday",
                "colors": [255, 65280],
                "animation": "chase",
                "speed": 200,
                "backgroundColor": 95530,
                "extraParameters": {
                    "0": {"name": "On Length", "value": 2},
                    "version": 0,
                },
            }
        ],
    }
    assert "uploaderId" not in json.dumps(reply["result"])
    assert reply["result"]["own_patterns"] == []


async def test_library_refuses_lights_from_other_integrations(hass, loaded_entry):
    # Given a light that does not belong to this integration.
    # When the card asks for its library.
    reply = _ask(hass, ws_library, "light.kitchen")
    # Then the request is refused without data.
    assert not reply["success"]
    assert reply["error"]["code"] == "not_found"


async def test_now_playing_reports_the_full_pattern(hass, loaded_entry):
    # Given the controller is playing a library pattern.
    pattern = {
        "name": "Red Green",
        "colors": [65280, 255],
        "animation": "pacman",
        "speed": 128,
        "direction": 5,
        "referencePatternId": "ref-1",
    }
    loaded_entry.data["devices"]["hub"]["state"] = {
        "onState": True,
        "pattern": pattern,
    }
    # When the card asks what is playing.
    reply = _ask(hass, ws_now_playing, _light(hass))
    # Then it receives the pattern's settings so it can animate them.
    assert reply["result"] == {"on": True, "kind": "pattern", "pattern": pattern}


async def test_now_playing_reports_off(hass, loaded_entry):
    # Given the lights are switched off.
    loaded_entry.data["devices"]["hub"]["state"] = {"onState": False}
    # When the card asks what is playing.
    reply = _ask(hass, ws_now_playing, _light(hass))
    # Then it is told the lights are off.
    assert reply["result"] == {"on": False}


def test_pattern_summary_ignores_unusable_entries():
    # Given library entries without usable pattern data.
    # When they are summarised.
    # Then nothing is produced, and missing colors become an empty list.
    assert pattern_summary(None) is None
    assert pattern_summary({"name": "Plain"}) == {"name": "Plain", "colors": []}


def test_card_version_matches_the_integration_version():
    # Given the bundled card and the integration manifest.
    manifest = json.loads((Path(CARD_FILE).parents[1] / "manifest.json").read_text())
    card = Path(CARD_FILE).read_text()
    # When the card states its own version.
    version = re.search(r'CARD_VERSION = "([^"]+)"', card).group(1)
    # Then the two match, so browsers fetch the new card after an update.
    assert version == manifest["version"]
    assert 'customElements.define("gemstone-pattern-card"' in card
