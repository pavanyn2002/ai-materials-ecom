# dev

Optional in R0 (plan §9): it is skipped to save cost, and local development runs on Docker Compose (R0-14). When a team needs real AWS services before staging, copy `../staging/main.tf` here with `environment = "dev"`, `vpc_cidr = "10.10.0.0/16"` and the smallest sizes, and point CI's branch opt-in at it.
