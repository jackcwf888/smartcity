import type { CLIAdapterModule } from "@paperclipai/adapter-utils";

export const localApiModelCLIAdapter: CLIAdapterModule = {
  type: "local_api_model",
  formatStdoutEvent: (line) => {
    console.log(line);
  },
};
