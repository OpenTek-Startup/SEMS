import { IsString, MaxLength } from 'class-validator';

export class MatriculeTemplateDto {
  /** e.g. NBC/{YYYY}/#### */
  @IsString()
  @MaxLength(40)
  template: string;
}
