# WYYYY updater release setup

WYYYY keeps updater signing private keys out of the repository. Runtime updater settings can be provided by the app settings UI today.

For a production release, configure these GitHub repository values before enabling signed updater artifacts:

- `WYYYY_UPDATE_ENDPOINT`: public HTTPS endpoint for the Tauri update manifest. The value may contain `{channel}` for `stable` / `beta` selection.
- `WYYYY_UPDATE_PUBKEY`: public Tauri updater verification key.
- `TAURI_SIGNING_PRIVATE_KEY`: Tauri updater signing private key (GitHub Actions secret, never commit it).
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: signing key password when applicable (GitHub Actions secret).

The public endpoint/key can safely be embedded into release builds. The private key must only be available to the release workflow that generates signed updater artifacts.

Until signed updater artifacts and the update manifest are published, leave the release defaults unset and use the in-app updater configuration only for controlled testing.
