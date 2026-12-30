# SENSR

SENSR helps workshop planners decide which machines to inspect first. It uses recorded sensor data from 100 machines to estimate the risk of failure in the next 24 or 48 hours.

You can review sensor readings, plan inspections around available technician hours and replay past forecasts to see what happened.

![SENSR dashboard showing machine count, forecast window and risk alerts](docs/images/overview.png)

## Local setup

Install Git, Python 3.10 or 3.11, and Node.js 22.16 or 24 with npm. The first setup needs internet access to download the data, install dependencies and train the models. After that, you can replay the recorded data offline.

### 1. Clone the repository

```sh
git clone https://github.com/KARTHICK-3056/sensr.git
cd sensr
```

### 2. Start the app

**Windows**

Double-click `start.bat` in the project folder. Keep the window open while SENSR starts. The first run can take several minutes. Your browser opens automatically when the app is ready. If SENSR is already running, double-clicking the file opens it again.

**macOS or Linux**

```sh
python3 -m venv .venv
source .venv/bin/activate
bash scripts/build.sh
python -m uvicorn service.main:app --port 8000
```

On macOS or Linux, you can skip the environment creation and build steps on later runs. Activate the environment and run the last command.

### 3. Open SENSR

If your browser does not open, use the address printed in the terminal, usually [http://127.0.0.1:8000](http://127.0.0.1:8000). Select **Machines** to review the risk ranking, then open **Inspections** to plan a shift. Press `Ctrl+C` in the server window to stop the app.

[Dataset on Kaggle](https://www.kaggle.com/datasets/arnabbiswas1/microsoft-azure-predictive-maintenance/versions/3)
