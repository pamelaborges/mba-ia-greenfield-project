import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class InitiateUploadDto {
  /** Original file name, used as the default title. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @ApiProperty({ example: 'aula.mp4', minLength: 1, maxLength: 255 })
  fileName: string;

  /** Declared size in bytes. The 10 GiB ceiling is a domain rule (413). */
  @IsInt()
  @Min(1)
  @ApiProperty({
    example: 52428800,
    minimum: 1,
    description: 'Declared size in bytes (max 10 GiB → 413 FILE_TOO_LARGE)',
  })
  fileSize: number;

  /** Declared MIME type. The allowlist is a domain rule (415). */
  @IsString()
  @IsNotEmpty()
  @ApiProperty({
    example: 'video/mp4',
    description:
      'One of video/mp4, video/quicktime, video/webm, video/x-matroska (else 415)',
  })
  contentType: string;

  /** Optional title; defaults to the file name without extension. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @ApiPropertyOptional({ example: 'Minha aula', minLength: 1, maxLength: 100 })
  title?: string;
}
