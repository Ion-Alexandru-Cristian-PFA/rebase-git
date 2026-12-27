import { NamePhrase } from "#web/components/ui/middle-cut-name.tsx";
import { useRepositoryCatalog } from "#web/features/repository-catalog/use-repository-catalog.ts";
import { pathFromHome } from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";

export function FolderPath({ path }: { readonly path: string }) {
  const { homeFolder } = useRepositoryCatalog();
  const shown = pathFromHome(path, homeFolder);
  return <NamePhrase name={shown} phrase={shown} />;
}
