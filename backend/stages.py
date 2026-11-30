"""Stage catalog assembly and predefined multi-step pipeline chains."""

import typing

import backend.adapters.base

STAGE_DEFINITIONS: typing.List[typing.Dict[str, str]] = [
    {
        "id": "stage_0_data",
        "code": "0",
        "title": "0-Data Preparation",
        "title_key": "stages.stage_0_data.title",
        "description": "WSI annotation conversion, tiling/patch generation, mask rasterization, and CV splitting.",
        "description_key": "stages.stage_0_data.description",
    },
    {
        "id": "stage_1_train",
        "code": "1",
        "title": "1-Model Training & Experiments",
        "title_key": "stages.stage_1_train.title",
        "description": "Train and tune segmentation models for histological whole-slide image analysis.",
        "description_key": "stages.stage_1_train.description",
    },
    {
        "id": "stage_2_infer",
        "code": "2",
        "title": "2-Inference & WSI Pipeline",
        "title_key": "stages.stage_2_infer.title",
        "description": "Run batch/patch inference, mask blending, overlay rendering, full-WSI stitching, and post-processing.",
        "description_key": "stages.stage_2_infer.description",
    },
    {
        "id": "stage_3_eval",
        "code": "3",
        "title": "3-Evaluation, Analysis & Tools",
        "title_key": "stages.stage_3_eval.title",
        "description": "Quantitative validation, result aggregation, metric plots, morphometric analysis, and visualization tools.",
        "description_key": "stages.stage_3_eval.description",
    },
]

PREDEFINED_CHAINS: typing.List[typing.Dict[str, typing.Any]] = []


class StageRegistry:
    def __init__(self, steps: typing.Optional[typing.List[backend.adapters.base.StepSpec]] = None) -> None:
        all_steps: typing.List[backend.adapters.base.StepSpec] = list(steps or [])
        all_steps.sort(key=lambda s: s.code)
        self._steps: typing.List[backend.adapters.base.StepSpec] = all_steps
        self._step_map: typing.Dict[str, backend.adapters.base.StepSpec] = {s.id: s for s in all_steps}
        self._chain_map: typing.Dict[str, typing.Dict[str, typing.Any]] = {
            c["id"]: c for c in PREDEFINED_CHAINS
        }

    def register_step(self, step: backend.adapters.base.StepSpec) -> None:
        self._step_map[step.id] = step
        self._steps = sorted(self._step_map.values(), key=lambda s: s.code)

    def get_step(self, step_id: str) -> typing.Optional[backend.adapters.base.StepSpec]:
        return self._step_map.get(step_id)

    def list_steps(self) -> typing.List[backend.adapters.base.StepSpec]:
        return list(self._steps)

    def get_chain(self, chain_id: str) -> typing.Optional[typing.Dict[str, typing.Any]]:
        return self._chain_map.get(chain_id)

    def list_chains(self) -> typing.List[typing.Dict[str, typing.Any]]:
        return list(PREDEFINED_CHAINS)

    def get_stages_payload(self) -> typing.List[typing.Dict[str, typing.Any]]:
        by_stage: typing.Dict[str, typing.List[typing.Dict[str, typing.Any]]] = {
            st["id"]: [] for st in STAGE_DEFINITIONS
        }
        for step in self._steps:
            if step.stage_id in by_stage:
                by_stage[step.stage_id].append(step.to_dict())

        payload: typing.List[typing.Dict[str, typing.Any]] = []
        for st in STAGE_DEFINITIONS:
            item = dict(st)
            item["steps"] = by_stage[st["id"]]
            payload.append(item)
        return payload
