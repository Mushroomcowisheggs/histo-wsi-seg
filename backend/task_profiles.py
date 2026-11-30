"""Unified Task Profiles defining class schemas, task modes, and RGB palettes."""

import typing


def _rgb_to_hex(rgb: typing.Sequence[int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(int(rgb[0]), int(rgb[1]), int(rgb[2]))


def _cls(
    profile_id: str,
    class_id: int,
    name: str,
    rgb: typing.List[int],
) -> typing.Dict[str, typing.Any]:
    return {
        "id": class_id,
        "name": name,
        "name_key": f"task_profiles.{profile_id}.class.{class_id}",
        "rgb": list(rgb),
        "hex": _rgb_to_hex(rgb),
    }


TASK_PROFILES: typing.List[typing.Dict[str, typing.Any]] = [
    {
        "id": "multilabel_microvascular",
        "name": "Microvascular Segmentation (Multilabel)",
        "name_key": "task_profiles.multilabel_microvascular.name",
        "engine": "wsi",
        "mode": "multilabel",
        "num_classes": 9,
        "description": "Multilabel histological microvascular structure segmentation preset.",
        "description_key": "task_profiles.multilabel_microvascular.description",
        "default_steps": [],
        "classes": [
            _cls("multilabel_microvascular", 1, "Arteriole lumen", [212, 0, 2]),
            _cls("multilabel_microvascular", 2, "Arteriole media", [255, 124, 121]),
            _cls("multilabel_microvascular", 3, "Arteriole adventitia", [227, 119, 194]),
            _cls("multilabel_microvascular", 4, "Venule lumen", [31, 119, 180]),
            _cls("multilabel_microvascular", 5, "Venule wall", [174, 199, 232]),
            _cls("multilabel_microvascular", 6, "Capillary lumen", [105, 45, 33]),
            _cls("multilabel_microvascular", 7, "Capillary wall", [196, 156, 148]),
            _cls("multilabel_microvascular", 8, "Immune cells", [150, 240, 52]),
            _cls("multilabel_microvascular", 9, "Nerve trunks", [144, 19, 254]),
        ],
    },
    {
        "id": "multiclass_hepatic_vessel",
        "name": "Hepatic Vessel Segmentation (Multiclass)",
        "name_key": "task_profiles.multiclass_hepatic_vessel.name",
        "engine": "wsi",
        "mode": "multiclass",
        "num_classes": 5,
        "description": (
            "Whole-slide hepatic vascular structure segmentation (Background, Portal vein, "
            "Central vein, Artery, Bile duct)."
        ),
        "description_key": "task_profiles.multiclass_hepatic_vessel.description",
        "default_steps": [],
        "classes": [
            _cls("multiclass_hepatic_vessel", 0, "Background", [0, 0, 0]),
            _cls("multiclass_hepatic_vessel", 1, "Portal vein", [0, 0, 255]),
            _cls("multiclass_hepatic_vessel", 2, "Central vein", [0, 255, 0]),
            _cls("multiclass_hepatic_vessel", 3, "Artery", [255, 0, 0]),
            _cls("multiclass_hepatic_vessel", 4, "Bile duct", [128, 0, 128]),
        ],
    },
    {
        "id": "binary_hepatic_lobule",
        "name": "Hepatic Lobule Segmentation (Binary)",
        "name_key": "task_profiles.binary_hepatic_lobule.name",
        "engine": "wsi",
        "mode": "binary",
        "num_classes": 1,
        "description": "Whole-slide hepatic lobule boundary segmentation and morphometric analysis.",
        "description_key": "task_profiles.binary_hepatic_lobule.description",
        "default_steps": [],
        "classes": [
            _cls("binary_hepatic_lobule", 0, "Background", [0, 0, 0]),
            _cls("binary_hepatic_lobule", 1, "Lobule", [255, 255, 0]),
        ],
    },
]

_PROFILE_MAP: typing.Dict[str, typing.Dict[str, typing.Any]] = {
    p["id"]: p for p in TASK_PROFILES
}


def get_task_profiles() -> typing.List[typing.Dict[str, typing.Any]]:
    return list(TASK_PROFILES)


def get_task_profile(profile_id: str) -> typing.Optional[typing.Dict[str, typing.Any]]:
    return _PROFILE_MAP.get(profile_id)
