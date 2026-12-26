import { stat } from "node:fs/promises";
import { BaseSequencer, type TestSpecification } from "vite-plus/test/node";

export class BalancedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const sized = await Promise.all(
      files.map(async (file) => ({
        file,
        size: (await stat(file.moduleId)).size,
      })),
    );
    sized.sort(
      (left, right) =>
        right.size - left.size ||
        left.file.moduleId.localeCompare(right.file.moduleId),
    );
    const shards = Array.from({ length: count }, () => ({
      files: [] as TestSpecification[],
      size: 0,
    }));
    for (const { file, size } of sized) {
      const smallest = shards.reduce((left, right) =>
        right.size < left.size ? right : left,
      );
      smallest.files.push(file);
      smallest.size += size;
    }
    return shards[index - 1]?.files ?? [];
  }
}
