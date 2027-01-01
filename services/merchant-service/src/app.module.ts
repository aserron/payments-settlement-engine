import { DynamicModule, Inject, Module, OnModuleDestroy } from "@nestjs/common";
import { MerchantApplicationService } from "./merchants/application/merchant.service";
import {
  CLOCK_PORT,
  ClockPort,
  ID_GENERATOR_PORT,
  IdGeneratorPort,
  MERCHANT_REPOSITORY,
  MERCHANT_USE_CASES,
  MerchantRepositoryPort,
} from "./merchants/domain/merchant.repository.port";
import { generateMerchantId } from "./merchants/domain/value-objects";
import { HealthController } from "./merchants/infrastructure/http/health.controller";
import { MerchantController } from "./merchants/infrastructure/http/merchant.controller";
import { SqliteDatabase } from "./merchants/infrastructure/persistence/sqlite-database";
import { SqliteMerchantRepository } from "./merchants/infrastructure/persistence/sqlite-merchant.repository";

export interface AppModuleOptions {
  readonly databasePath: string;
}

const SQLITE_DATABASE = Symbol("SQLITE_DATABASE");

@Module({})
export class AppModule implements OnModuleDestroy {
  constructor(
    @Inject(SQLITE_DATABASE)
    private readonly sqlite: SqliteDatabase,
  ) {}

  onModuleDestroy(): void {
    this.sqlite.close();
  }

  static forRoot(options: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [MerchantController, HealthController],
      providers: [
        {
          provide: SQLITE_DATABASE,
          useFactory: () => new SqliteDatabase(options.databasePath),
        },
        {
          provide: MERCHANT_REPOSITORY,
          useFactory: (sqlite: SqliteDatabase): MerchantRepositoryPort =>
            new SqliteMerchantRepository(sqlite),
          inject: [SQLITE_DATABASE],
        },
        {
          provide: CLOCK_PORT,
          useValue: { now: () => new Date() } satisfies ClockPort,
        },
        {
          provide: ID_GENERATOR_PORT,
          useValue: { nextMerchantId: () => generateMerchantId() } satisfies IdGeneratorPort,
        },
        {
          provide: MERCHANT_USE_CASES,
          useFactory: (
            repo: MerchantRepositoryPort,
            clock: ClockPort,
            idGen: IdGeneratorPort,
          ) => new MerchantApplicationService(repo, clock, idGen),
          inject: [MERCHANT_REPOSITORY, CLOCK_PORT, ID_GENERATOR_PORT],
        },
      ],
    };
  }
}
