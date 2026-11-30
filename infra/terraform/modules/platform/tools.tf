# One-off operator tasks (R0-11, infra/docs/bootstrap.md): the tools image holds the whole
# workspace. By default it runs scripts/provision-database.ts (create or rotate each service's
# database role); with a command override, scripts/provision-service-clients.ts (create or rotate
# Identity clients). It is the only task that reads the master secret or writes service secrets;
# services only ever read their own.

locals {
  db_service_secrets = { for svc in ["identity", "payments", "comms", "core-api"] : svc => module.secrets.secret_arns[svc] }
}

resource "aws_cloudwatch_log_group" "tools" {
  name              = "/ecs/${var.environment}/tools"
  retention_in_days = 90
  kms_key_id        = module.kms.key_arn
}

resource "aws_iam_role" "tools_execution" {
  name = "${var.environment}-tools-execution"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "tools_execution" {
  role       = aws_iam_role.tools_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "tools_task" {
  name = "${var.environment}-tools-task"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "tools_task" {
  role = aws_iam_role.tools_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = concat([module.database.master_secret_arn], values(module.database.role_secret_arns), values(module.secrets.secret_arns))
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:PutSecretValue"]
        Resource = concat(values(module.database.role_secret_arns), values(module.secrets.secret_arns))
      },
      { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = module.kms.key_arn },
    ]
  })
}

resource "aws_ecs_task_definition" "tools" {
  family                   = "${var.environment}-tools"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.tools_execution.arn
  task_role_arn            = aws_iam_role.tools_task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }
  container_definitions = jsonencode([{
    name      = "tools"
    image     = "${var.image_registry}/tools:${var.image_tag}"
    essential = true
    command   = ["node", "dist/provision-database.js"]
    environment = [for k, v in {
      AWS_REGION           = data.aws_region.current.region
      ENV_NAME             = local.name
      DB_PROXY_ENDPOINT    = module.database.proxy_endpoint
      DB_MASTER_SECRET_ARN = module.database.master_secret_arn
      DB_SERVICE_SECRETS   = jsonencode(local.db_service_secrets)
      SERVICE_SECRETS      = jsonencode(module.secrets.secret_arns)
    } : { name = k, value = v }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.tools.name
        awslogs-region        = data.aws_region.current.region
        awslogs-stream-prefix = "tools"
      }
    }
  }])
}

output "tools_task_family" {
  value = aws_ecs_task_definition.tools.family
}
