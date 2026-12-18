"""An account-wide legacy override must never redirect another controller."""

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry


async def test_ambiguous_legacy_override_cannot_redirect_other_controller(
    coordinator, vendor
):
    # Given two controllers and an old account-wide host override with no device selection.
    vendor.devices[0]["hub"] = {"localIp": "192.0.2.10", "tcpEnabled": True}
    vendor.devices.append(
        {
            "id": "other",
            "name": "Garage",
            "hub": {"localIp": "192.0.2.11", "tcpEnabled": True},
        }
    )
    vendor.states["other"] = {"onState": True, "color": 65280}
    coordinator._host_override = "192.0.2.10"
    coordinator.data = await coordinator._async_update_data()
    # When the garage is switched off.
    await coordinator.async_set_power("other", False)
    # Then the request reaches the garage's discovered address and leaves the house on.
    assert vendor.writes[-1][0:2] == ("local", "other")
    assert vendor.states["hub"]["onState"]
    assert not vendor.states["other"]["onState"]


async def test_options_reject_url_and_bind_valid_host_to_controller(
    hass, entry, coordinator, enable_custom_integrations
):
    # Given an account with one known controller and its real Home Assistant options flow.
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    # When a URL is submitted in place of a host, then a plain hostname is submitted.
    rejected = await hass.config_entries.options.async_configure(
        flow["flow_id"], {"host": "http://192.0.2.10/path"}
    )
    accepted = await hass.config_entries.options.async_configure(
        flow["flow_id"], {"host": "controller.local"}
    )
    # Then invalid input gets a field error and the accepted override is explicitly bound to the hub.
    assert rejected["errors"] == {"host": "invalid_host"}
    assert accepted["data"]["host"] == "controller.local"
    assert accepted["data"]["host_device_id"] == "hub"


@pytest.mark.parametrize("permission", [False, True])
async def test_pinned_address_still_enables_local_commands_with_consent(
    hass, vendor, cognito_external, enable_custom_integrations, permission
):
    # Given a controller whose local commands are off and an address typed in by hand.
    vendor.devices[0]["hub"] = {"localIp": "192.0.2.10", "tcpEnabled": False}
    entry = MockConfigEntry(
        domain="gemstone_lights",
        version=1,
        minor_version=2,
        data={"email": "test@example.invalid", "password": "test-password"},
        unique_id="test@example.invalid",
        options={
            "enable_local": permission,
            "host": "192.0.2.20",
            "host_device_id": "hub",
        },
    )
    entry.add_to_hass(hass)
    # When the integration starts and refreshes.
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    try:
        await entry.runtime_data.async_refresh()
        await hass.async_block_till_done()
        # Then local commands are switched on only with consent, and the typed address is kept.
        assert [w for w in vendor.writes if w[0] == "cloud"] == (
            [("cloud", "hub", "/deviceControl/deviceSettings", {"tcpEnabled": True})]
            if permission
            else []
        )
        assert entry.runtime_data._local["hub"].host == "192.0.2.20"
    finally:
        await hass.config_entries.async_unload(entry.entry_id)
        await hass.async_block_till_done()
