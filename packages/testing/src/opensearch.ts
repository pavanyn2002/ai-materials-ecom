import { GenericContainer, Wait } from 'testcontainers';

/** The same image as docker-compose.yml's `opensearch` service (docs/design/search.md §6). */
export const OPENSEARCH_IMAGE = 'opensearchproject/opensearch:3.9.0';

export interface TestOpenSearch {
  /** Base URL, e.g. `http://localhost:32768`; no security plugin, so no credentials. */
  readonly url: string;
  stop(): Promise<void>;
}

/**
 * Starts a throwaway single-node OpenSearch with the security plugin off and a small heap, so a
 * suite can share it on a machine that runs other containers. `heap` is a JVM size, e.g. `256m`.
 */
export async function startOpenSearch(options: { heap?: string } = {}): Promise<TestOpenSearch> {
  const heap = options.heap ?? '256m';
  const container = await new GenericContainer(OPENSEARCH_IMAGE)
    .withEnvironment({
      'discovery.type': 'single-node',
      DISABLE_SECURITY_PLUGIN: 'true',
      DISABLE_INSTALL_DEMO_CONFIG: 'true',
      OPENSEARCH_JAVA_OPTS: `-Xms${heap} -Xmx${heap}`,
      // Tests and benchmarks fill small disks; never refuse writes for disk watermarks.
      'cluster.routing.allocation.disk.threshold_enabled': 'false',
    })
    .withExposedPorts(9200)
    .withWaitStrategy(
      Wait.forHttp('/_cluster/health?wait_for_status=yellow&timeout=5s', 9200).forStatusCode(200),
    )
    .withStartupTimeout(180_000)
    .start();
  return {
    url: `http://${container.getHost()}:${container.getMappedPort(9200)}`,
    stop: async () => {
      await container.stop();
    },
  };
}
