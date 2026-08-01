<?php

declare(strict_types=1);

namespace App;

use Symfony\Bundle\FrameworkBundle\Kernel\MicroKernelTrait;
use Symfony\Component\HttpKernel\Kernel as BaseKernel;

final class Kernel extends BaseKernel
{
    use MicroKernelTrait;

    public function getCacheDir(): string
    {
        return sys_get_temp_dir() .
            '/rulereplay-symfony-cache-' .
            (string) getmypid();
    }

    public function getLogDir(): string
    {
        return sys_get_temp_dir() .
            '/rulereplay-symfony-log-' .
            (string) getmypid();
    }
}
