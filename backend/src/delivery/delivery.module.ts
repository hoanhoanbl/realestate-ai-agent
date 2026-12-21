import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryAction } from './delivery-action.entity';
import { DeliveryActionsController, DeliveryActionsReviewController } from './delivery-actions.controller';
import { DeliveryActionsService } from './delivery-actions.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([DeliveryAction])],
  controllers: [DeliveryActionsController, DeliveryActionsReviewController],
  providers: [DeliveryActionsService],
  exports: [DeliveryActionsService],
})
export class DeliveryModule {}
