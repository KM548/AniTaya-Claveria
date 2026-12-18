# AniTaya Claveria

The active website exposes the AniTaya landing page and an administrator login/dashboard. Farmer-facing screens and their original frontend/backend source are preserved in [`website farmer side`](./website%20farmer%20side/); they are not served by the active website. Administrators can still manage existing farmer accounts, reports, support requests, and profile edits from the dashboard.

For the complete website/mobile architecture, workflows, and calculation formulas, see [AniTaya System Documentation](../docs/ANITAYA_SYSTEM_DOCUMENTATION.md).

## MongoDB Atlas setup

The Express API is the only database client; the website and Flutter mobile app continue to use its existing API. Set `MONGODB_URI` and `MONGODB_DB_NAME` in the server's private `.env` (or deployment environment). The URI must be kept server-side, must not use a `VITE_` prefix, and must never be committed. The example database name is `AnitayaclaveriaDB`. Rotate the Atlas database-user password if its connection URI has been shared in chat, then set the replacement URI locally without pasting it into chat.

The API uses the existing SQLite query layer only as an in-memory request workspace. Before each API request it loads the imported MongoDB collections into memory, then transactionally saves any changes back to Atlas before returning the response. A MongoDB lock serializes API requests across instances. Atlas transactions must be enabled (Atlas clusters support them). This compatibility approach preserves current API behavior but reloads the collections for every request, so it is intended for the current small dataset and should be replaced with native asynchronous MongoDB repositories before substantial growth.

### Importing existing data with Compass

The server's previous SQLite database is retained as a backup at `data/weather.sqlite`. To make a fresh Compass-importable JSON array per SQLite table:

```powershell
Set-Location AniTayaWebsite
npm.cmd run db:export-sqlite
```

Each file in `data/mongodb-export/` corresponds to one collection with the same table name; import each file into its matching collection. Do not import `manifest.json`; it is export metadata. The API accepts collection names with underscores, spaces, or singularized names. Documents include account password hashes, session-token hashes, farmer profiles, and other private data, so keep the files secured and remove them when they are no longer needed. The exporter is read-only and refuses to overwrite files.
To refresh an existing export from the retained SQLite backup, run:

```powershell
npm.cmd run db:export-sqlite -- --force
```

To export the live MongoDB data used by the website and mobile app instead:

```powershell
npm.cmd run db:export-mongodb
```

The API requires every collection in the current schema to exist in the configured database. The extra `manifest` collection, if imported, is ignored. Do not edit the application collections in Compass while the API is running; app writes are coordinated through its MongoDB lock.

## Run locally

Requirements: Node.js 22.13 or newer, npm, and Python 3.11 or 3.12.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ai/requirements.txt
.\.venv\Scripts\Activate.ps1
npm.cmd install
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run dev
```

The first AI-service startup downloads the model from Hugging Face and caches it locally; allow time and disk space for the initial download. `npm run dev` starts the Node API and local FastAPI model service, then starts Vite after the API health check succeeds. It uses `.venv` directly for Python, so activating the environment in the shell is not required. Open the Vite URL printed in the terminal (normally `http://localhost:5173`). The API connects to MongoDB Atlas. Forecast, map data, and the initial model download require an internet connection.

Local API, website, and AI-service hosts and ports, along with external API origins, are centralized in [`network.config.json`](./network.config.json). Deployment-specific values can still be supplied through environment variables such as `VITE_API_BASE_URL` and `PORT`.

### GitHub Pages

The GitHub Actions workflow builds and publishes the Vite frontend at `https://KM548.github.io/AniTaya-Claveria/`. In **Settings → Pages**, set the build and deployment source to **GitHub Actions**. The first deployment runs after pushing to `main` (or can be started from the Actions tab).

GitHub Pages hosts only static files. It does not run the Express API, MongoDB, or the Python AI service, so sign-in, admin tools, and other `/api` features require deploying those services separately and configuring the frontend to use the deployed API. Use a full-stack host if you need all features on one deployment.

To enable administrator sign-in while keeping the website on GitHub Pages:

1. In Render, create a **Blueprint** from this repository and deploy the `render.yaml` service. When prompted, enter the MongoDB Atlas connection string and the administrator email and password. Keep these values in Render's environment settings; never put them in the repository. The MongoDB Atlas network access rules must allow connections from Render.
2. In GitHub, open **Settings → Secrets and variables → Actions → Variables**, add `VITE_API_BASE_URL` with the HTTPS origin Render assigned to `anitaya-api` (for example, `https://anitaya-api.onrender.com`, with no trailing slash or `/api`).
3. Rerun **Deploy website to GitHub Pages** from the Actions tab. If the URL is missing or is not HTTPS, the workflow warns but still deploys the static website; API features such as administrator sign-in remain unavailable until the API is configured.

The API allows credentialed requests only from the frontend origin in `network.config.json` (or its `ALLOWED_APP_ORIGINS` override). Because GitHub Pages and Render are different sites, browsers that block third-party cookies may prevent the session cookie from persisting; for reliable sign-in across browsers, use a custom domain for the site and an API subdomain under that same domain, then update the network config and `VITE_API_BASE_URL`. Render's free service may sleep when idle, so the first sign-in request after inactivity can take longer. The Python crop-analysis service is not included in this API deployment and must be deployed separately to enable crop analysis.

The landing page's **Download Android App** link downloads `ATC Version 10.1.apk` from the GitHub Release tagged `v10.1`. Upload the release APK as `ATC Version 10.1.apk` before deploying the website. Keep this release build configured for the publicly reachable HTTPS API.

### Run the mobile services without the website

The mobile app only needs the Node API and the FastAPI model service; Vite and the website frontend are not involved. From `AniTayaWebsite`, activate the Python environment created above, configure the database and administrator settings in `.env`, then run:

```powershell
npm.cmd run mobile:dev
```

This starts the API in API-only mode on port `3001` and the AI service on loopback port `8000`; no web frontend is started or served. Check `http://localhost:3001/healthz` for API readiness. For a standard Android emulator, run `flutter run` from the mobile project; its default API URL (`http://10.0.2.2:3001`) reaches the host computer. For a USB-connected device, run `adb reverse tcp:3001 tcp:3001` and use `flutter run --dart-define=ANITAYA_API_URL=http://127.0.0.1:3001`. For a phone on Wi-Fi, use `flutter run --dart-define=ANITAYA_API_URL=http://<computer-LAN-IP>:3001`, keep both devices on the same trusted network, and allow inbound TCP port 3001 through the computer firewall. The API binds to `0.0.0.0` for device access; do not expose this development setup directly to the public internet.

For production, deploy the API and AI service as separate processes/services with private database credentials, HTTPS for mobile-to-API traffic, firewall restrictions, and a protected API-to-AI connection. Build and install the Flutter app with `ANITAYA_API_URL` set to the HTTPS API origin. The website can be stopped or deployed independently.

The mobile Crop analysis feature sends corn-leaf photos to AniTaya's FastAPI service, which runs `ixrbhii/maize-disease-convnext` locally and returns a prediction. Photos and results are stored in the MongoDB `crop_analysis_history` collection, scoped to the signed-in account, and retained until account deletion removes that account's records. Photos are not sent to Hugging Face's hosted inference API. The live MongoDB export includes these photos and results; secure the export like other private account data. The model recognizes 11 maize conditions, so results beyond the four prototype classes are possible. Confidence and recommendations are informational estimates, not diagnoses or treatment advice; have local agriculture staff confirm suspected disease. The model is distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); its model card requests credit to “Multi-crop disease models, IXR (agritechixr)” and its training datasets, including [LeafNet](https://huggingface.co/datasets/enalis/LeafNet). See [ixrbhii/maize-disease-convnext](https://huggingface.co/ixrbhii/maize-disease-convnext).

After an analysis, farmers can submit its photo and prediction as a community disease report. The API fills the report barangay from the signed-in farmer profile and records the model condition, confidence, possible cause, recommended next steps, and risk-reduction guidance. New reports remain pending administrator review before publication. Crop-analysis records, including photos and whether they were shared, are held in the MongoDB `crop analysis history` collection (the API also recognizes the underscore-named alias). Run `npm.cmd run db:export-crop-analysis` to export just that collection to `data/mongodb-export/crop_analysis_history.json`, or `npm.cmd run db:export-mongodb` to refresh all collection files. The targeted export writes the saved records in MongoDB Extended JSON format.

By default, the AI service binds to the loopback host and port in `network.config.json` and needs no service token. If running it on a separate host, start Uvicorn behind a firewall and HTTPS reverse proxy, set `CROP_ANALYSIS_SERVICE_URL` to its HTTPS origin, and configure the same strong `CROP_ANALYSIS_SERVICE_TOKEN` for the Node API and AI service. Keep the service on a trusted network; the token is not intended as a substitute for network controls.

The Flutter Web development app can also connect directly to the API at `http://localhost:3001`; in non-production mode, the API permits credentialed requests only from localhost and loopback origins.

Before creating an administrator, edit `.env` and set `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 12 characters. The account is created with administrator access on first launch. If the account already exists, startup grants it administrator access without changing its password. An existing account can also be promoted with:

```powershell
npm.cmd run admin:promote -- user@example.com
```

### Password recovery

The sign-in dialog includes a forgot-password flow. To enable it, configure all three settings in `.env` (or the deployment environment):

- `SMTP_URL`: SMTP connection URL, for example `smtps://username:password@smtp.example.com:465` (URL-encode special characters in credentials).
- `MAIL_FROM`: verified sender address/name, for example `AniTaya Claveria <no-reply@example.com>`.
- `APP_BASE_URL`: the app's origin, for example `http://localhost:5173` locally or the public `https://` origin in production.

Without all three settings, recovery requests explain that email recovery is not configured. Reset tokens are stored hashed, expire after 30 minutes, and can only be used once. Requests are rate-limited; responses do not disclose whether an email address belongs to an account. If mail delivery fails, the server logs the delivery error and invalidates that reset link. An SMTP provider or mailbox is required; free-tier availability and limits depend on that provider.

## Archived Farmer workspace

The following describes the farmer workspace preserved in [`website farmer side`](./website%20farmer%20side/). It is not available in the active website.

The farmer workspace includes notifications for currently active administrator notices, a farmer profile that stores the farmer's name, barangay, and preferred crops on their account, a crop weather-fit comparison, a crop calendar that displays the selected crop's image alongside its plan and month-by-month grid of seasonal planting windows and estimated growing stages, a community disease-report board, an optional leaf image analysis, and municipal support requests (shown as “Subscriptions” in the app). The crop plan and growing-stage grid appear together in one panel. Administrators can publish notices as a broadcast (shown in the weather notice banner and notifications) or notifications only; publishing a new broadcast moves the previous broadcast to notifications only, so at most one notice is broadcast at a time. Each visitor can dismiss a broadcast banner for their own browser/account; dismissal does not remove the notice from Admin News or other visitors' screens. Farmers can request package delivery or choose pickup, then track accepted requests through package preparation, handoff, delivery or pickup, and completion checkpoints. Each farmer account starts with 1,000 support credits; all support options cost 750 credits by default and the selected cost is deducted when a request is submitted. Declined requests are refunded. Administrators can add or subtract credits for individual or all farmer accounts and configure the cost of each support option. The crop calendar timeline includes one month before seasonal forecast coverage and extends through the estimated crop cycle; the current month is highlighted. Months without seasonal forecast data are marked “No data,” still show stage overlap, and are not scored as planting recommendations. Crop calendar timelines are indicative planning aids, not local agronomic recommendations; confirm planting dates and varieties with the Claveria Municipal Agriculture Office. New disease reports remain private while pending review; administrators can edit them, publish them to the community, hide them, or delete them. Published reports, photos, and the submitting farmer's profile name are public; the posting account's email is not shown. Optional on-device AI disease estimates and prevention recommendations are included when available and are unverified. Support requests and administrator replies are private to the submitting farmer and authorized administrators. Administrators can accept or decline requests, update fulfillment checkpoints, and send a message visible to the requester.

The admin dashboard also manages barangays and their representative map coordinates, crop sustainability guides, manual seasonal forecast JSON files, user roles and recent activity, and public weather notices. In Seasonal forecasts, administrators can upload a compatible JSON file, edit its JSON and filename, select which saved forecast is shown to users, or delete old files. Forecast JSON is validated and stored in MongoDB; deleting the active file switches to the newest remaining file, and the final file cannot be deleted until another is added. The Profile edits section lets administrators approve or reject farmer edit requests and review before-and-after snapshots for completed edits. In Crop sustainability, administrators can add crops by dropping a JSON file, export a crop profile, update it by importing a replacement JSON file, hide or restore it, and permanently delete it. Crop editors also let administrators add, replace, or delete a crop image (JPEG, PNG, or WebP, up to 450 KB); uploaded images and imported profile JSON are stored with their crop record in MongoDB. Imports accept the detailed crop profile format used in `crop data/*.json` or the compact JSON format available from the dashboard's template download. The crop score uses imported temperature, rainfall, water-requirement, maturity, and dry-spell values with the available forecast. In Monitor users, administrators can activate or deactivate accounts, apply temporary bans (1 hour to 365 days) or permanent bans, and permanently delete accounts. Account status changes immediately invalidate existing sessions, and at least one active administrator must remain. Deleting a user retains their notices under the administrator performing the deletion. Administrators can activate or deactivate each weather map layer, arrange the internal and external map lists, and view the providers and limitations for weather and reference data. Hiding a barangay or crop removes it from public lists without deleting it; delete actions are permanent.

Seasonal Weather and Crop sustainability share a saved estimation-source selector: the up-to-six-month ECMWF SEAS5 model from Open-Meteo, the administrator-selected manual PAGASA forecast, or a historical barangay climate baseline when one is available. The [initial PAGASA JSON](<./manual seasonal forecast/anitaya_source_pagasa.json>) is seeded into MongoDB on first startup; administrators may add, edit, activate, and delete forecast files in the Seasonal forecasts dashboard section. The selected manual forecast displays its categorical outlook and supporting historical/regional context. These files do not provide numeric monthly forecast rainfall amounts or daily forecast sequences, so Crop sustainability labels crops “Not scored” instead of deriving a numeric fit from historical averages or categories. Crop calendar planting-window calculations continue to use Open-Meteo, which is noted when the manual source is selected. With Open-Meteo selected, monthly temperature and rainfall are compared with broad crop-planning ranges for common crops; rainfall ranges are expressed per month. These scores are **not** validated yield or crop-survival probabilities, agronomic advice, or guarantees. Seasonal models are uncertain at farm scale and are not bias-corrected. Soil, varieties, planting dates, crop stage, irrigation, pests, and farm practices are not assessed. Confirm decisions with local agriculture staff.

The historical climate source uses daily records in `sheets.Master_Daily_Data` with `datetime`, `temp_c`, `tempmin_c`, `tempmax_c`, and `precip_mm` fields. Admins can download a JSON schema template and upload or remove a dataset for each barangay under **Admin → Barangays**. Uploads require at least one complete year of daily records, a maximum file size of 13 MB, and are validated for duplicate dates and missing calendar days. Poblacion is initially populated from `manual seasonal forecast/anitaya_Poblacion_Claveria_Master_2006_2025.json`. Historical monthly averages and average annual longest dry spells inform crop-fit comparisons; they are not future forecasts, survival probabilities, yield predictions, or agronomic advice. The crop calendar continues to use Open-Meteo.

The website's optional leaf classifier runs in the browser with TensorFlow.js. The mobile app's Crop analysis uses the local FastAPI model service described above; it does not require an Inference Providers token. The website classifier and mobile corn model are separate systems. Disease report publishing is also separate; photos submitted in reports are stored by this app for community review.

### Train and install the on-device model

The training script trains a classifier head on ImageNet MobileNetV2 using the TensorFlow Datasets PlantVillage 1.0.2 dataset (54,303 images, 38 labels), evaluates a held-out split, and exports a TensorFlow.js model bundle. MobileNetV2 is used here for its established compatibility with the browser's TensorFlow.js Layers runtime. Training needs internet access to download the dataset and ImageNet weights. Colab or Kaggle may offer free GPU sessions, but their availability, limits, and duration can change; training can also run on CPU.

1. In a Python 3.11 or 3.12 Colab/Kaggle notebook, upload `ml/train_leaf_model.py` and `ml/requirements-colab.txt` to the notebook working directory (or clone the project repo), then install the requirements file.
2. From the repo root, run `python ml/train_leaf_model.py --epochs 8 --batch-size 32 --output-dir /content/leaf-disease-export`. If you uploaded the files directly into Colab's `/content`, use `python /content/train_leaf_model.py ...` instead. The script creates `leaf-disease-export.zip`.
3. In Colab, download it with `from google.colab import files; files.download("/content/leaf-disease-export.zip")`. Extract the ZIP and copy its contents (`model.json`, weight shard files, and `model-info.json`) into `public/models/leaf-disease/`, replacing the placeholder `model-info.json`.
4. Build and deploy the app. Open Crop analysis and run one scan while online so the model files are cached; on supported browsers, subsequent scans can work offline.

No API key or GPU server is needed for inference. The included PlantVillage classes cover corn, some vegetables, and other non-local crops; the model cannot diagnose rice, cassava, banana, coconut, cacao, or coffee. "Other" runs the unfiltered classifier and may identify a crop outside the selected farm crop. PlantVillage images are mostly controlled-background images, so validation accuracy on its held-out split does not establish accuracy on Claveria field photos. The model's confidence is not the chance its answer is correct. Dataset access and redistribution terms should be checked against the [TensorFlow Datasets PlantVillage entry](https://www.tensorflow.org/datasets/catalog/plant_village) and its cited [Mendeley source](https://data.mendeley.com/datasets/tywbtsjrjv/1) before redistributing data or model weights. Do not treat a result as a confirmed diagnosis or apply treatment without local expert advice.

This avoids per-request Hugging Face inference charges, but the AI service still uses server compute and storage; hosting the app, storing shared reports, and using weather providers may also have costs.

## Production

1. Set `NODE_ENV=production`, `PORT`, `MONGODB_URI`, `MONGODB_DB_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in the deployment environment. Keep the MongoDB URI private. To enable password recovery, also set `SMTP_URL`, `MAIL_FROM`, and `APP_BASE_URL` (HTTPS).
2. Create and activate a Python 3.11/3.12 environment, install dependencies with `python -m pip install -r ai/requirements.txt`, then run `npm.cmd install` and `npm.cmd run build`. Keep the Python environment activated when starting Node so its child AI process uses those installed packages.
3. Run `npm.cmd start`; this starts Express and the local FastAPI service. Ensure the deployment has network access to download the model on first startup and persistent Hugging Face cache storage. If the AI service is hosted remotely, use its HTTPS origin and set the matching `CROP_ANALYSIS_SERVICE_TOKEN` on both services.
4. Express serves the built application and API on the same origin.
5. Terminate TLS at the server or trusted reverse proxy. Production session cookies are Secure, HttpOnly, and SameSite=Strict. Keep a protected backup of the original SQLite database until the Atlas data and API have been verified.

MongoDB Atlas transactions are required for API writes. The compatibility storage layer coordinates requests with a MongoDB lock; it serializes API traffic and reloads the small application dataset on each request. Restrict administrator access to trusted accounts; administrator roles can be granted at startup or with the CLI command above.

## Data sources and forecast limits

- **Forecasts:** [Open-Meteo](https://open-meteo.com/), using its public forecast API. The application refreshes the selected forecast every 15 minutes. Provider model output is guidance and can differ from on-the-ground conditions.
- **Seasonal outlook:** [Open-Meteo's Seasonal Forecast API](https://open-meteo.com/en/docs/seasonal-forecast-api), providing ECMWF SEAS5 monthly mean temperature, precipitation, and model-climate anomalies for up to six months. The model grid is about 36 km, output is not bias-corrected, and it may not represent local barangay conditions. Anomalies compare a model forecast to the provider's modeled climate baseline; they are not probabilities.
- **Manual seasonal outlook:** The initial [PAGASA outlook JSON](<./manual seasonal forecast/anitaya_source_pagasa.json>) is copied to MongoDB on first startup. Administrators can upload, edit, activate, and delete additional compatible forecast JSON files; the active file is served to users and the selected estimation source is saved as a browser preference. Forecasts provide categorical rainfall guidance, regional temperature ranges, dry-day context, historical references, and interpretation notes. Historical values are not forecast amounts, province-level context is not barangay-specific, and manual files cannot produce daily calendar forecasts or numeric crop-fit scores.
- **Location list:** Claveria and its 24 barangays, based on the [Philippine Standard Geographic Code barangay list](https://psgc.gitlab.io/api/barangays/). Barangay weather-map markers use representative locations from [OpenStreetMap](https://www.openstreetmap.org/copyright); they are model estimates, not barangay-wide observations.
- **Base map:** [OpenStreetMap](https://www.openstreetmap.org/copyright).
- **Radar overlay:** [RainViewer](https://www.rainviewer.com/), when a recent tile frame is available. Radar coverage and availability are determined by the upstream service and are not guaranteed for every part of Claveria.
- **Selectable forecast map layers:** Open-Meteo current model values for temperature, wind speed, and cloud cover, plus the next three hours of forecast rainfall at representative locations in Claveria's barangays. These are model estimates at the displayed points, not ground-station observations or interpolated readings between locations.
- **Selected map location:** Signed-in farmers' weather pages and in-app maps may continue using saved farm coordinates on existing profiles. New and edited farmer profiles no longer collect or display a farm pin. Otherwise, forecasts use the selected Claveria location; provider maps use its coordinates where supported.
- **Official Philippine radar and satellite map:** The map view can also open the interactive [PAGASA radar page](https://www.pagasa.dost.gov.ph/radar), which embeds the PAGASA-linked [PANaHON map](https://panahon.gov.ph/?trg=iframe&req=radar.rain-rate). PANaHON is nationwide and does not accept a location from the app; the selected location and coordinates are shown so users can navigate to it on the provider's map. Its observation data may have gaps or errors; follow PAGASA advisories for official warnings.
- **Embedded weather maps:** [Windy.com](https://www.windy.com/) and [meteoblue](https://www.meteoblue.com/en/weather/maps/index) are shown in the map view using their provider widgets and centered on the app's selected location (including saved farm coordinates on existing profiles). Meteoblue's embedded map does not support a custom farm marker, so the app does not add one; its provider-controlled markers and layers cannot be customized by the app. Windy's tropical cyclone layer displays provider track guidance, not official warnings. Their layers, data, availability, and any consent requirements are controlled by each provider.
- **External-only weather maps:** [Zoom Earth](https://zoom.earth/maps/radar/), [MSN Weather](https://www.msn.com/en-ph/weather/maps), and [Weather.com](https://weather.com/maps) remain direct links because their map pages block or fail to render reliably in third-party frames. Their links use the selected coordinates where supported; the app does not bypass provider restrictions.
- **Official advisories:** [PAGASA](https://www.pagasa.dost.gov.ph/). This application does not ingest or issue official PAGASA warnings.

The production app caches its shell and same-origin model assets with a service worker for repeat/offline use. Weather refreshes, account actions, and community report uploads still need a network connection.

Open-Meteo's free forecast endpoint supplies up to 16 days of daily model output. The 30-day calendar therefore shows actual provider forecasts for the available horizon and explicitly marks later days unavailable; it does not fabricate day-by-day forecasts. Weather beyond the reliable model horizon cannot be represented as precise daily conditions.

The seasonal page shows monthly model outlooks, not daily predictions. Seasonal models are uncertain and should be used for broad planning only; rely on short-range forecasts for near-term decisions and PAGASA for official warnings.

The analysis page summarizes forecast values with simple thresholds. It is not a meteorologist's assessment, a typhoon tracker, or a safety warning. Always follow official PAGASA and local-government advisories.

## Accounts and privacy

Visitors who are not signed in are shown a dedicated access page instead of the farmer workspace or admin dashboard. Farmers can sign in or create an account there; administrator accounts use the separate administrator sign-in option and must be provisioned by an administrator or during setup. After sign-in, both farmers and administrators must accept the current Terms and Conditions before using their workspace. The text is also available on the Information page; administrators can edit it in the Terms & Conditions section, and each actual edit creates a new version that all accounts must accept. Accounts are stored in MongoDB. Passwords are hashed with bcrypt; sessions use random opaque tokens stored as hashes and are delivered in HttpOnly cookies. Saved locations and farmer profiles are linked to signed-in accounts; interface preferences are stored in the browser. Registration collects a farmer's name, barangay, and preferred crops without requesting location permission. The Farmer Profile displays the account email, farmer name, barangay, and preferred crops; it no longer displays a farm location or map. Farmer profile fields are read-only unless an administrator approves a profile edit request. Approved edits are single-use, and the admin dashboard records before-and-after profile snapshots; account email is never editable. No weather-provider API key is required.

