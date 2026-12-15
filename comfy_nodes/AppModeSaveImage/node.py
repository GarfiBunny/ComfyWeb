import os

from nodes import SaveImage


class AppModeSaveImage(SaveImage):
    """SaveImage variant that writes into an absolute directory chosen by Comfy Web."""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "images": ("IMAGE",),
                "output_dir": ("STRING", {"default": ""}),
                "filename_prefix": ("STRING", {"default": "image"}),
            }
        }

    RETURN_TYPES = ()
    FUNCTION = "save_images"
    OUTPUT_NODE = True
    CATEGORY = "Comfy Web"

    def save_images(self, images, output_dir, filename_prefix="image", prompt=None, extra_pnginfo=None):
        raw = str(output_dir or "")
        if not os.path.isabs(raw):
            raise ValueError("AppModeSaveImage: output_dir 必须是绝对路径。")
        target = os.path.abspath(raw)
        os.makedirs(target, exist_ok=True)
        previous = self.output_dir
        self.output_dir = target
        try:
            return super().save_images(images, filename_prefix, prompt, extra_pnginfo)
        finally:
            self.output_dir = previous


NODE_CLASS_MAPPINGS = {"AppModeSaveImage": AppModeSaveImage}
NODE_DISPLAY_NAME_MAPPINGS = {"AppModeSaveImage": "Comfy Web Save Image"}
