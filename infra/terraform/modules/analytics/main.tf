# The analytics lake (R0-10, ADR-0016): Firehose writes the workers' JSON lines to
# s3://<lake>/events/dt=YYYY-MM-DD/, Glue holds the table with date partition projection, and
# Athena has a workgroup and the saved daily-active-staff query.

variable "name" {
  type = string
}

variable "lake_bucket" {
  type = string
}

variable "lake_bucket_arn" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "projection_start" {
  description = "First day partition projection covers."
  type        = string
  default     = "2026-10-01"
}

resource "aws_iam_role" "firehose" {
  name = "${var.name}-firehose"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "firehose.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "firehose" {
  role = aws_iam_role.firehose.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:AbortMultipartUpload", "s3:GetBucketLocation", "s3:GetObject", "s3:ListBucket", "s3:ListBucketMultipartUploads", "s3:PutObject"]
        Resource = [var.lake_bucket_arn, "${var.lake_bucket_arn}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey", "kms:Decrypt"]
        Resource = var.kms_key_arn
      },
    ]
  })
}

resource "aws_kinesis_firehose_delivery_stream" "events" {
  name        = "${var.name}-events"
  destination = "extended_s3"

  server_side_encryption {
    enabled  = true
    key_type = "CUSTOMER_MANAGED_CMK"
    key_arn  = var.kms_key_arn
  }

  extended_s3_configuration {
    role_arn            = aws_iam_role.firehose.arn
    bucket_arn          = var.lake_bucket_arn
    buffering_size      = 64
    buffering_interval  = 300 # events visible in Athena within about five minutes (R0-10 Verify: 15)
    compression_format  = "GZIP"
    kms_key_arn         = var.kms_key_arn
    prefix              = "events/dt=!{partitionKeyFromQuery:dt}/"
    error_output_prefix = "errors/!{firehose:error-output-type}/dt=!{timestamp:yyyy-MM-dd}/"

    dynamic_partitioning_configuration {
      enabled = true
    }

    processing_configuration {
      enabled = true
      processors {
        type = "MetadataExtraction"
        parameters {
          parameter_name  = "MetadataExtractionQuery"
          parameter_value = "{dt: .at[0:10]}"
        }
        parameters {
          parameter_name  = "JsonParsingEngine"
          parameter_value = "JQ-1.6"
        }
      }
      processors {
        type = "AppendDelimiterToRecord"
      }
    }
  }
}

resource "aws_glue_catalog_database" "this" {
  name = replace("${var.name}_analytics", "-", "_")
}

resource "aws_glue_catalog_table" "events" {
  name          = "events"
  database_name = aws_glue_catalog_database.this.name
  table_type    = "EXTERNAL_TABLE"
  parameters = {
    "classification"              = "json"
    "projection.enabled"          = "true"
    "projection.dt.type"          = "date"
    "projection.dt.format"        = "yyyy-MM-dd"
    "projection.dt.range"         = "${var.projection_start},NOW"
    "projection.dt.interval"      = "1"
    "projection.dt.interval.unit" = "DAYS"
    "storage.location.template"   = "s3://${var.lake_bucket}/events/dt=$${dt}/"
  }
  partition_keys {
    name = "dt"
    type = "string"
  }
  storage_descriptor {
    location      = "s3://${var.lake_bucket}/events/"
    input_format  = "org.apache.hadoop.mapred.TextInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat"
    ser_de_info {
      serialization_library = "org.openx.data.jsonserde.JsonSerDe"
      parameters = {
        "mapping.requestid"     = "requestId"
        "ignore.malformed.json" = "false"
      }
    }
    columns {
      name = "id"
      type = "string"
    }
    columns {
      name = "event"
      type = "string"
    }
    columns {
      name = "actor"
      type = "struct<type:string,id:string>"
    }
    columns {
      name = "org"
      type = "string"
    }
    columns {
      name = "props"
      type = "string"
    }
    columns {
      name = "at"
      type = "string"
    }
    columns {
      name = "requestid"
      type = "string"
    }
  }
}

resource "aws_athena_workgroup" "this" {
  name          = var.name
  force_destroy = false
  configuration {
    enforce_workgroup_configuration    = true
    publish_cloudwatch_metrics_enabled = true
    bytes_scanned_cutoff_per_query     = 10737418240 # 10 GB guard
    result_configuration {
      output_location = "s3://${var.lake_bucket}/athena-results/"
      encryption_configuration {
        encryption_option = "SSE_KMS"
        kms_key_arn       = var.kms_key_arn
      }
    }
  }
}

resource "aws_athena_named_query" "daily_active_staff" {
  name      = "daily-active-staff"
  workgroup = aws_athena_workgroup.this.name
  database  = aws_glue_catalog_database.this.name
  query     = replace(file("${path.module}/../../../athena/daily_active_staff.sql"), "analytics.events", "${aws_glue_catalog_database.this.name}.events")
}

output "firehose_stream" {
  value = aws_kinesis_firehose_delivery_stream.events.name
}

output "firehose_arn" {
  value = aws_kinesis_firehose_delivery_stream.events.arn
}

output "athena_workgroup" {
  value = aws_athena_workgroup.this.name
}

output "athena_database" {
  value = aws_glue_catalog_database.this.name
}
