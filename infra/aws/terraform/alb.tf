# Balanceador público (research.md R2, R3): solo existe encendido. Un único destino, el gateway nginx, que reparte
# `/` a la web y `/api/*` a los servicios. Solo atiende el hostname del demo; cualquier otro Host recibe 404.

resource "aws_lb" "publico" {
  count                      = var.encendido ? 1 : 0
  name                       = "${local.prefijo}-alb"
  load_balancer_type         = "application"
  internal                   = false
  security_groups            = [aws_security_group.alb.id]
  subnets                    = aws_subnet.publica[*].id
  idle_timeout               = 75
  drop_invalid_header_fields = true
}

resource "aws_lb_target_group" "gateway" {
  name                 = "${local.prefijo}-gateway"
  port                 = local.servicios.gateway.puerto
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = aws_vpc.principal.id
  deregistration_delay = 15

  health_check {
    path                = local.servicios.gateway.salud
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "https" {
  count             = var.encendido ? 1 : 0
  load_balancer_arn = aws_lb.publico[0].arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.publico.certificate_arn

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "No encontrado"
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "hostname" {
  count        = var.encendido ? 1 : 0
  listener_arn = aws_lb_listener.https[0].arn
  priority     = 10

  condition {
    host_header {
      values = [local.hostname]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.gateway.arn
  }
}

resource "aws_lb_listener" "http" {
  count             = var.encendido ? 1 : 0
  load_balancer_arn = aws_lb.publico[0].arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "redirect"
    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}
