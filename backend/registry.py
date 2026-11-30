"""Dynamic architecture/encoder/optimizer/loss registry for histo-wsi-seg."""

import inspect
import typing

import backend.config_loader

FALLBACK_SMP_ARCHITECTURES: typing.List[str] = [
    "DeepLabV3",
    "DeepLabV3Plus",
    "FPN",
    "Linknet",
    "MAnet",
    "PAN",
    "PSPNet",
    "Segformer",
    "UPerNet",
    "Unet",
    "UnetPlusPlus",
]

FALLBACK_SMP_ENCODERS: typing.List[str] = [
    "densenet121",
    "efficientnet-b0",
    "efficientnet-b3",
    "efficientnet-b5",
    "efficientnet-b7",
    "mobilenet_v2",
    "resnet18",
    "resnet34",
    "resnet50",
    "resnet101",
    "se_resnet50",
    "timm-mobilenetv3_large_100",
    "timm-regnetx_002",
    "timm-regnetx_064",
    "timm-regnety_120",
    "vgg16",
]

FALLBACK_OPTIMIZERS: typing.List[str] = [
    "Adadelta",
    "Adagrad",
    "Adam",
    "AdamW",
    "Adamax",
    "NAdam",
    "RAdam",
    "RMSprop",
    "SGD",
    "SparseAdam",
]

FALLBACK_LOSSES: typing.List[str] = [
    "dice",
    "jaccard",
    "focal",
    "lovasz",
    "tversky",
    "soft_bce",
]


def _list_torch_optimizers() -> typing.List[str]:
    try:
        import torch.optim  # type: ignore

        opts: typing.List[str] = []
        for attr_name in dir(torch.optim):
            if attr_name.startswith("_"):
                continue
            attr = getattr(torch.optim, attr_name, None)
            if (
                inspect.isclass(attr)
                and issubclass(attr, torch.optim.Optimizer)
                and attr is not torch.optim.Optimizer
            ):
                opts.append(attr_name)
        return sorted(set(opts)) or list(FALLBACK_OPTIMIZERS)
    except Exception:
        return list(FALLBACK_OPTIMIZERS)


def _list_smp_options() -> typing.Tuple[bool, typing.List[str], typing.List[str]]:
    try:
        import segmentation_models_pytorch as smp  # type: ignore

        archs: typing.List[str] = []
        base_cls = getattr(getattr(smp, "base", None), "SegmentationModel", None)
        if base_cls is not None:
            for attr_name in dir(smp):
                if attr_name.startswith("_"):
                    continue
                attr = getattr(smp, attr_name, None)
                if inspect.isclass(attr) and issubclass(attr, base_cls) and attr is not base_cls:
                    archs.append(attr_name)

        encoders: typing.List[str] = []
        if hasattr(smp, "encoders") and hasattr(smp.encoders, "get_encoder_names"):
            encoders = list(smp.encoders.get_encoder_names())

        return True, sorted(set(archs)), sorted(set(encoders))
    except Exception:
        return False, [], []


def build_catalog(cfg: backend.config_loader.AppConfig) -> typing.Dict[str, typing.Any]:
    """Return a JSON-serializable catalog of available model and training options."""
    _ = cfg
    smp_available, smp_archs, smp_encoders = _list_smp_options()
    optimizers = _list_torch_optimizers()
    losses = list(FALLBACK_LOSSES)
    encoder_weights = ["imagenet", "none"]

    using_fallback = False
    if not smp_archs:
        smp_archs = list(FALLBACK_SMP_ARCHITECTURES)
        using_fallback = True
    if not smp_encoders:
        smp_encoders = list(FALLBACK_SMP_ENCODERS)
        using_fallback = True

    return {
        "source": "smp" if smp_available and not using_fallback else "fallback",
        "smp_available": smp_available,
        "using_fallback": using_fallback,
        "architectures": smp_archs,
        "encoders": smp_encoders,
        "encoder_weights": encoder_weights,
        "optimizers": optimizers,
        "losses": losses,
    }
