import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native ONNX Runtime binding used by the sentence-embedding model: load it
  // from node_modules at runtime instead of bundling it.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  // The native binding is loaded dynamically, so file tracing misses it.
  outputFileTracingIncludes: {
    "/api/embeddings/generate": [
      "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node",
      "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1",
      "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime_providers_shared.so",
    ],
  },
  outputFileTracingExcludes: {
    // GPU providers (~270 MB) are never used on CPU-only servers; leaving them
    // out keeps the embedding route under serverless bundle-size limits.
    "*": [
      "node_modules/onnxruntime-node/bin/**/libonnxruntime_providers_cuda.so",
      "node_modules/onnxruntime-node/bin/**/libonnxruntime_providers_tensorrt.so",
      "node_modules/onnxruntime-web/**",
      // Locally downloaded model weights: fetched at runtime instead.
      "node_modules/@huggingface/transformers/.cache/**",
    ],
  },
};

export default nextConfig;
