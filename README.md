# CloudScale Lab

**Build. Distribute. Scale. Monitor.**

CloudScale Lab is a hands-on learning project that demonstrates a small containerized application platform with reverse-proxy load balancing, metrics collection, dashboards, load testing, and CPU-based automatic scaling.

The lab was built and tested locally on macOS using Docker Desktop and a Docker bridge network. It uses a Node.js/Express application written in TypeScript, Nginx, Prometheus, cAdvisor, Grafana, a TypeScript scaling controller, and k6.

> **Project status:** Core lab completed. Both scale-out (7 → 8 replicas) and scale-in (8 → 7 replicas) were successfully demonstrated. This is a local educational lab, not a production-ready autoscaler.

## What the lab demonstrates

- Run multiple copies of the same containerized application.
- Route HTTP requests through an Nginx reverse proxy.
- Collect application metrics with Prometheus.
- Collect container resource metrics with cAdvisor.
- Display application and container metrics in Grafana.
- Generate load with k6.
- Scale the application fleet based on average CPU utilization.
- Update Nginx upstreams and Prometheus file-based service discovery when replicas change.
- Use atomic file replacement when updating the Nginx configuration to avoid exposing partially written configuration files.

## Architecture

```text
                         +----------------------+
                         |       k6 client      |
                         |  load-testing script |
                         +----------+-----------+
                                    |
                                    v
                         +----------------------+
                         |   Nginx Load Balancer|
                         |   localhost:8080     |
                         +----------+-----------+
                                    |
                       cloudscale-network (Docker)
                                    |
              +---------------------+---------------------+
              |          |          |          |           |
              v          v          v          v           v
          app-server-1 app-server-2 ...    app-server-7 app-server-8
              |          |                     |           |
              +----------+---------------------+-----------+
                                    |
                          /metrics endpoints
                                    |
                                    v
                         +----------------------+
                         |      Prometheus      |
                         |    localhost:9090    |
                         +----------+-----------+
                                    |
                                    v
                         +----------------------+
                         |       Grafana        |
                         |    localhost:3000    |
                         +----------------------+

       cAdvisor (localhost:8081) ---- container resource metrics
                    |
                    v
       Scaling controller (TypeScript, host process)
          |             |                |
          |             |                +--> Docker API/CLI
          |             +--> Nginx config + reload
          +--> Prometheus file_sd targets
          |
          +--> Controller metrics exporter :9100
```

## Technology stack

| Component                     | Purpose                                                                                                                           |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Node.js, Express, TypeScript  | Sample HTTP application and metrics                                                                                               |
| Docker                        | Containerize and run application replicas                                                                                         |
| Docker Compose / Docker CLI   | Local container and network operations (the lab's recorded setup used Docker CLI for key services)                                |
| Nginx                         | Reverse proxy and load balancer                                                                                                   |
| Prometheus                    | Scrape and store metrics                                                                                                          |
| cAdvisor                      | Expose container CPU and memory metrics                                                                                           |
| Grafana                       | Visualize metrics                                                                                                                 |
| k6                            | Generate HTTP load and report performance                                                                                         |
| TypeScript scaling controller | Discover containers, evaluate CPU policy, and scale replicas                                                                      |
| Ministack / LocalStack        | Local AWS-emulation environment available in the broader learning setup; not required for the demonstrated local autoscaling flow |

## Repository layout

The project was organized approximately as follows:

```text
cloudscale-lab/
├── application/
│   ├── src/
│   │   └── server.ts
│   ├── Dockerfile
│   ├── package.json
│   ├── tsconfig.json
│   └── .yarnrc.yml
├── docs/
├── infrastructure/
│   ├── autoscaling/
│   ├── load-balancer/
│   │   └── nginx.conf
│   ├── ministack/
│   └── networking/
├── load-testing/
│   ├── results/
│   └── scripts/
│       └── autoscaling-test.js
├── monitoring/
│   ├── grafana/
│   └── prometheus/
│       ├── prometheus.yml
│       └── file_sd/
│           └── application-targets.json
├── scaling-controller/
│   ├── src/
│   │   ├── config/
│   │   ├── docker/
│   │   ├── metrics/
│   │   ├── nginx/
│   │   ├── prometheus/
│   │   ├── scaling/
│   │   └── types/
│   ├── .env.example
│   ├── package.json
│   └── tsconfig.json
└── scripts/
```

The exact files may evolve. Check each package's `package.json` and the configuration files in your checkout before running commands.

## Scaling policy used in the lab

| Setting                      |                          Value |
| ---------------------------- | -----------------------------: |
| Minimum replicas             |                              4 |
| Maximum replicas             |                              8 |
| Scale-out CPU threshold      |                      Above 60% |
| Scale-in CPU threshold       |                      Below 20% |
| Consecutive high-CPU samples |                              3 |
| Consecutive low-CPU samples  |                             20 |
| Monitoring interval          |                     15 seconds |
| Scale-out increment          | 2, limited by maximum replicas |
| Cooldown                     |                     60 seconds |

The policy uses sustained CPU conditions rather than reacting to one sample. With a 15-second monitoring interval, 3 consecutive high samples take roughly 45 seconds to collect; 20 consecutive low samples take roughly 5 minutes. Actual decision timing depends on when the condition begins relative to the monitoring loop.

## Local endpoints

These were the local endpoints used during the lab. They assume the services are running with the same port mappings.

| Service                          | URL                           |
| -------------------------------- | ----------------------------- |
| Application through Nginx        | http://localhost:8080         |
| Application health through Nginx | http://localhost:8080/health  |
| Prometheus                       | http://localhost:9090         |
| Prometheus targets               | http://localhost:9090/targets |
| Grafana                          | http://localhost:3000         |
| cAdvisor                         | http://localhost:8081         |
| Scaling controller metrics       | http://localhost:9100/metrics |
| Scaling controller health        | http://localhost:9100/health  |

The application exposes `/`, `/health`, `/api/work?durationMs=...`, and `/metrics`. The `/api/work` endpoint performs configurable CPU-intensive work and was used to exercise the scaling policy.

## Running and observing the lab

The original setup was assembled incrementally. Before starting, confirm that Docker Desktop is running and that the application image, Docker network, service containers, configuration files, and environment variables exist.

Typical workflow:

1. Start Docker Desktop.
2. Ensure the `cloudscale-network` Docker network exists.
3. Build the application image from the `application/` directory using its Dockerfile.
4. Start the monitoring services (Prometheus, cAdvisor, and Grafana) using the configuration and run commands in your checkout.
5. Start the Nginx container with the `infrastructure/load-balancer` directory mounted read-only at `/etc/nginx/conf.d`.
6. Start the application replicas on `cloudscale-network`.
7. Start the scaling controller from `scaling-controller/`.
8. Open the Grafana dashboard and Prometheus targets page.
9. Run the k6 test from the repository root:

```bash
k6 run load-testing/scripts/autoscaling-test.js
```

The k6 script targets `http://localhost:8080` by default. It can be overridden with `BASE_URL`, if supported by the script version in your checkout.

### Useful verification commands

```bash
# List application containers
docker ps --filter "label=com.cloudscale.role=application"

# Validate Nginx configuration
docker exec cloudscale-lb nginx -t

# Test application through the load balancer
curl -i http://localhost:8080/health

# Inspect Nginx upstream configuration
cat infrastructure/load-balancer/nginx.conf

# Check Prometheus targets
open http://localhost:9090/targets

# Run the load test
k6 run load-testing/scripts/autoscaling-test.js
```

The scaling controller was run in development mode from its directory:

```bash
cd scaling-controller
yarn install
yarn typecheck
yarn build
yarn dev
```

Use the actual scripts and dependency versions in the checked-out `package.json`. Do not assume the example commands start every supporting service; service startup commands depend on the local configuration.

## How automatic scaling works

### Scale-out

1. The controller discovers running application containers and checks their health.
2. It reads container CPU utilization.
3. It calculates average CPU utilization across the healthy fleet.
4. If average CPU remains above 60% for 3 consecutive samples, it requests scale-out.
5. It creates the required application container(s), up to the maximum of 8.
6. It waits for the new container's health check to pass.
7. It updates Prometheus file-based service discovery.
8. It updates the Nginx upstream configuration and reloads Nginx.
9. It records a 60-second cooldown after successful scaling.

### Scale-in

1. The controller observes average CPU below 20% for 20 consecutive samples.
2. It chooses a container for removal while respecting the minimum of 4 replicas.
3. It removes that container from the Nginx upstream and reloads Nginx first.
4. It stops and removes the Docker container.
5. It updates Prometheus file-based service discovery.
6. It records the cooldown after successful scaling.

Removing a backend from Nginx before stopping it prevents new requests from being routed to the container being removed.

## Important implementation detail: safe Nginx updates

An earlier scale-in attempt exposed a race: writing directly to a bind-mounted Nginx configuration file can truncate the file before the new contents have been completely written. Nginx may read the partial file and reject the configuration.

The lab was changed to mount the **configuration directory** into the container and use an atomic file replacement strategy:

1. Write the new configuration to a temporary file in the same directory.
2. Rename the temporary file over the destination file (same-filesystem rename).
3. Run `nginx -t`.
4. Reload Nginx.
5. If the update fails, restore the previous configuration and validate/reload the restored version.

This approach was tested successfully during both scale-in and scale-out. Keep the temporary file in the same directory as the destination so the rename can be atomic on the same filesystem.

## Verified results

The following outcomes were observed during the completed lab:

- A scale-in from 8 replicas to 7 completed successfully.
- The controller removed `app-server-8` from Nginx before stopping and removing its container.
- Prometheus service discovery was updated to 7 targets.
- A subsequent k6 run generated 1,484 requests at approximately 6.16 requests/second.
- During that run, average CPU reached approximately 98.30% and the controller scaled from 7 to 8.
- The new `app-server-8` passed its health check.
- Prometheus registered 8 application targets and Nginx included all 8 upstream servers.
- Final verification showed 8/8 application targets UP, cAdvisor 1/1 UP, Nginx configuration valid, and the load-balancer health endpoint returning a healthy response.
- The k6 run had 1 request timeout out of 1,484 requests (reported failure rate 0.06%); the configured threshold of less than 5% passed.

These are results from one local test environment, not performance guarantees.

## Known limitations and next steps

This project is a learning prototype. It should not be treated as production-ready without additional design, testing, and security work.

Not yet verified or implemented as a complete production feature:

- Automatic replacement/recovery when a container becomes unhealthy or crashes.
- Robust failure handling for every partial scale-out and scale-in step.
- Distributed coordination or leader election for multiple controller instances.
- Persistent controller state and cooldown state across restarts.
- Secure secrets management, authentication, authorization, and TLS.
- Production-grade health/readiness checks and graceful request draining.
- Resource-aware scaling beyond average CPU, including memory, request rate, queue depth, and latency.
- Multi-host scheduling, orchestration, and high availability.
- Alerting, audit logs, and operational runbooks.
- Repeated performance tests and investigation of the single 15-second k6 timeout.

Potential next learning exercises:

1. Simulate an application container failure and observe traffic and controller behavior.
2. Implement a deliberate unhealthy-container replacement workflow.
3. Improve load distribution and test it with a larger request sample.
4. Investigate the k6 timeout and compare latency under different load profiles.
5. Add alert rules and notifications.
6. Recreate the architecture using AWS services such as an Application Load Balancer, EC2 Auto Scaling Group, CloudWatch, and an appropriate deployment pipeline.

## Troubleshooting notes

### Nginx reports a configuration syntax error

```bash
docker exec cloudscale-lb nginx -t
```

Inspect the mounted configuration directory and host-side file:

```bash
docker exec cloudscale-lb ls -la /etc/nginx/conf.d/
cat infrastructure/load-balancer/nginx.conf
```

Do not return to in-place truncating writes. Use the atomic update flow and validate before reload.

### Prometheus does not show a new replica

- Check that the new container is healthy and connected to `cloudscale-network`.
- Inspect `monitoring/prometheus/file_sd/application-targets.json`.
- Open `http://localhost:9090/targets`.
- Check Prometheus logs and its mounted configuration.

### Load balancer returns an error

- Check `docker ps`.
- Check that the backend containers are connected to the same Docker network as Nginx.
- Validate Nginx with `nginx -t`.
- Inspect Nginx logs using `docker logs cloudscale-lb`.

### Controller cannot start its metrics exporter

Check whether port 9100 is already occupied:

```bash
lsof -nP -iTCP:9100 -sTCP:LISTEN
```

Stop only the process you have identified as the stale controller/exporter, then restart the controller.

## Learning outcomes

By completing this lab, a learner practices:

- Containerizing a TypeScript service.
- Creating and inspecting Docker networks and containers.
- Configuring an Nginx reverse proxy.
- Designing CPU-based scaling policies with thresholds, sample windows, and cooldowns.
- Discovering containers and validating health.
- Updating service discovery dynamically.
- Exposing and querying Prometheus metrics.
- Joining cAdvisor resource metrics with container metadata.
- Building Grafana dashboards.
- Running load tests and interpreting latency, throughput, and failure rates.
- Understanding safe configuration updates and the ordering of scale-in operations.

---

**Project:** CloudScale Lab  
**Tagline:** Build. Distribute. Scale. Monitor.  
**Status:** Core local autoscaling demonstration completed.
