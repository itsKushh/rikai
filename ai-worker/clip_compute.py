"""Desktop compute preferences and GPU providers for Clips, independent of UI rendering."""

import ctypes
import os
import sys
import uuid
from dataclasses import dataclass
from functools import lru_cache


@dataclass(frozen=True)
class Compute:
    gpu: bool = False
    strict: bool = False
    duty: int = 100
    threads: int = 0

    @classmethod
    def read(cls, settings):
        gpu = settings.get("device") == "cuda"
        duty = settings.get("gpu_duty")
        threads = settings.get("cpu_threads")
        return cls(
            gpu,
            gpu and settings.get("strict_cuda") is True,
            max(10, min(100, duty)) if gpu and type(duty) is int else 100,
            min(os.cpu_count() or 1, max(0, threads)) if type(threads) is int else 0,
        )


@lru_cache(maxsize=1)
def nvidia_adapter():
    """DirectML device_id uses DXGI enumeration, not CUDA ordinals (notably on laptops)."""
    if sys.platform != "win32":
        return None

    class Description(ctypes.Structure):
        _fields_ = [
            ("name", ctypes.c_wchar * 128),
            ("vendor", ctypes.c_uint32),
            ("device", ctypes.c_uint32),
            ("subsystem", ctypes.c_uint32),
            ("revision", ctypes.c_uint32),
            ("vram", ctypes.c_size_t),
            ("system", ctypes.c_size_t),
            ("shared", ctypes.c_size_t),
            ("luid", ctypes.c_uint32 * 2),
            ("flags", ctypes.c_uint32),
        ]

    ptr = ctypes.c_void_p

    def call(obj, slot, args=(), values=()):
        table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ptr)))[0]
        return ctypes.WINFUNCTYPE(ctypes.c_long, ptr, *args)(table[slot])(obj, *values)

    factory = ptr()
    iid = uuid.UUID("770aae78-f26f-4dba-a829-253c83d1b387").bytes_le  # IDXGIFactory1
    dxgi = ctypes.WinDLL("dxgi.dll", winmode=0x800)  # System32
    create = dxgi.CreateDXGIFactory1
    create.argtypes = [ptr, ctypes.POINTER(ptr)]
    create.restype = ctypes.c_long
    if create(ctypes.create_string_buffer(iid), ctypes.byref(factory)) < 0:
        return None
    best, memory = None, -1
    try:
        for index in range(64):
            adapter = ptr()
            # IDXGIFactory1::EnumAdapters1, IDXGIAdapter1::GetDesc1, IUnknown::Release.
            if (
                call(
                    factory,
                    12,
                    (ctypes.c_uint, ctypes.POINTER(ptr)),
                    (index, ctypes.byref(adapter)),
                )
                < 0
            ):
                break
            try:
                desc = Description()
                if (
                    call(
                        adapter,
                        10,
                        (ctypes.POINTER(Description),),
                        (ctypes.byref(desc),),
                    )
                    < 0
                ):
                    continue
                if desc.vendor == 0x10DE and not desc.flags & 2 and desc.vram > memory:
                    best, memory = index, desc.vram
            finally:
                call(adapter, 2)
    finally:
        call(factory, 2)
    return best


def gpu_provider(ort):
    available = ort.get_available_providers()
    if "CUDAExecutionProvider" in available:
        return "CUDAExecutionProvider", {
            "device_id": 0,
            "use_tf32": 0,
            "cudnn_conv_algo_search": "HEURISTIC",
        }
    if "DmlExecutionProvider" in available:
        index = nvidia_adapter()
        if index is not None:
            return "DmlExecutionProvider", {"device_id": index}
    raise ValueError("gpu")


def new_session(ort, path, compute, gpu):
    ort.disable_telemetry_events()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = compute.threads or min(os.cpu_count() or 1, 4)
    opts.inter_op_num_threads = 1
    opts.log_severity_level = 3
    opts.enable_cpu_mem_arena = False
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    if not gpu:
        return ort.InferenceSession(
            str(path), opts, providers=["CPUExecutionProvider"]
        ), "CPU"

    name, options = gpu_provider(ort)
    if name == "DmlExecutionProvider":
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        opts.enable_mem_pattern = False
    # Keep a failed provider from silently changing the backend during a render.
    opts.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
    session = ort.InferenceSession(str(path), opts, providers=[(name, options)])
    session.disable_fallback()
    if session.get_providers()[:1] != [name]:
        raise ValueError("gpu")
    return session, "DirectML" if name == "DmlExecutionProvider" else "CUDA"
