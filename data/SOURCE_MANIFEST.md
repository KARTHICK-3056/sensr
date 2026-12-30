# Microsoft Azure Predictive Maintenance

[Dataset on Kaggle, version 3](https://www.kaggle.com/datasets/arnabbiswas1/microsoft-azure-predictive-maintenance/versions/3) · [Checksums](MANIFEST.md) · [Data checks](../docs/results/eda_summary.json)

This public benchmark simulates a fleet of 100 machines. SENSR verified its local Kaggle download against the tables in the [pinned forecasting project](https://github.com/DIVYESH-HARI/workshop-machine-failure-forecast/tree/26cd1875df7608013d3775866756f5d19e6ba98e/data/raw). Clean builds use the latter as a mirror. The preparation script restores the Kaggle file line endings and requires all five SHA-256 hashes to match. Raw tables are excluded from Git. The Kaggle listing gives no clear redistribution license.

| CSV | Rows | Fields |
| --- | ---: | --- |
| PdM_telemetry | 876,100 | datetime, machineID, volt, rotate, pressure, vibration |
| PdM_errors | 3,919 | datetime, machineID, errorID |
| PdM_maint | 3,286 | datetime, machineID, comp |
| PdM_failures | 761 | datetime, machineID, failure |
| PdM_machines | 100 | machineID, model, age |

The telemetry runs from 1 January 2015 at 06:00 to 1 January 2016 at 06:00. Rotation is a proxy for load. There is no temperature column. Simultaneous component failures on the same machine count as one event, giving 719 distinct events.

Daily snapshots use records strictly before 06:00. Sensor windows restart at maintenance. Targets cover the next 24 or 48 hours. The evaluation excludes recent failures, insufficient history and negatives without a complete observation window. See the [29 model inputs](../docs/results/feature_ledger.csv).
