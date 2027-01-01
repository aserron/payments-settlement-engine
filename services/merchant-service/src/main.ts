import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ProblemDetailsExceptionFilter } from "./merchants/infrastructure/http/problem-details.filter";
import { RequestLoggingInterceptor } from "./merchants/infrastructure/http/request-logging.interceptor";

async function bootstrap(): Promise<void> {
  const port = Number(process.env.PORT ?? "8081");
  const databasePath = process.env.DATABASE_PATH ?? "./data/merchants.db";

  const app = await NestFactory.create(AppModule.forRoot({ databasePath }), {
    logger: ["error", "warn"],
  });

  app.useGlobalFilters(new ProblemDetailsExceptionFilter());
  app.useGlobalInterceptors(new RequestLoggingInterceptor());
  app.enableShutdownHooks();

  await app.listen(port, "0.0.0.0");
  process.stdout.write(
    `${JSON.stringify({
      level: "info",
      service: "merchant-service",
      message: "listening",
      port,
      database_path: databasePath,
      timestamp: new Date().toISOString(),
    })}\n`,
  );
}

void bootstrap();
