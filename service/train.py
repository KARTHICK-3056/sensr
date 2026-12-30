"""Run the pinned training pipeline with separate output paths per horizon."""
from src import train
from src.data import MODELS, REPORTS, load_config


def main():
    config = load_config()
    if config["horizon_hours"] != 48:
        raise ValueError("Keep 48 hours as the primary forecast.")
    train.main()
    # The upstream CLI reads module-level settings. Keep its source unchanged.
    train.MODELS = MODELS / "24h"
    train.REPORTS = REPORTS / "24h"
    train.load_config = lambda: {**config, "horizon_hours": 24}
    train.main()


if __name__ == "__main__":
    main()
